
// Must be the first import: it loads .env, then removes secrets from
// process.env so no child process can inherit them.
import { secrets } from './secrets';
import { createClient } from '@supabase/supabase-js';
import { DeploymentProcessor } from './deploymentProcessor';
import { AgentRunProcessor } from './agentRunProcessor';
import { agent } from './agent';
import { heavyWorkLock } from './heavyWorkLock';
import * as http from 'http';

const supabaseUrl = secrets.supabaseUrl;
const supabaseServiceKey = secrets.supabaseServiceRoleKey;

if (!supabaseUrl || !supabaseServiceKey) {
  console.error('Missing required environment variables: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseServiceKey);

// Two independent loops share this process: deployments (deploy, validate
// and verify_aws jobs) and agent runs (chat generations). Heavy work in both
// goes through heavyWorkLock, so at most one build runs at a time. Several
// agent runs are in flight at once: their LLM steps run freely, and each
// waits for the lock only at its tsc validation step.
class DeploymentWorker {
  private processor: DeploymentProcessor;
  private agentRuns: AgentRunProcessor;
  private isRunning = false;
  private pollInterval = 10000; // 10 seconds
  // Shorter: someone is waiting in the chat for this one.
  private agentPollInterval = 2000;
  // Runs in flight. Mostly waiting on the LLM, so cheap; the unique index on
  // agent_runs already limits each user to one.
  private maxConcurrentAgentRuns = 3;
  private activeAgentRuns = new Set<Promise<void>>();
  private pruneInterval = 60 * 60 * 1000; // 1 hour
  private lastPruneAt = 0;

  constructor() {
    this.processor = new DeploymentProcessor(supabase, agent);
    this.agentRuns = new AgentRunProcessor(supabase, agent, this.processor);
  }

  async start() {
    console.log('🚀 Deployment worker starting...');
    if (!agent) console.warn('⚠️ No LLM_API_KEY / ZAI_API_KEY: agent runs will fail and knowledge analysis is off');
    this.isRunning = true;

    // Before polling: anything still 'running' was cut off by a restart.
    await this.agentRuns.failInterruptedRuns();

    // Start health check server
    this.startHealthServer();

    // Start both polling loops
    this.pollForDeployments();
    this.pollForAgentRuns();
  }

  private startHealthServer() {
    const server = http.createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ 
          status: 'healthy', 
          timestamp: new Date().toISOString(),
          worker: 'running'
        }));
      } else {
        res.writeHead(404);
        res.end('Not found');
      }
    });

    server.listen(8080, () => {
      console.log('📊 Health server running on port 8080');
    });
  }

  private async pollForDeployments() {
    while (this.isRunning) {
      try {
        console.log('🔍 Checking for pending deployments...');
        
        // Get pending deployments
        const { data: deployments, error } = await supabase
          .from('deployments')
          .select('*')
          .eq('status', 'pending')
          .order('created_at', { ascending: true })
          .limit(1);

        if (error) {
          console.error('Error fetching deployments:', error);
        } else if (deployments && deployments.length > 0) {
          const deployment = deployments[0];
          console.log(`📦 Processing deployment: ${deployment.id}`);
          
          try {
            // verify_aws is one STS call; it shouldn't queue behind builds.
            if (deployment.job_type === 'verify_aws') {
              await this.processor.processDeployment(deployment);
            } else {
              await heavyWorkLock.runExclusive(() => this.processor.processDeployment(deployment));
            }
          } catch (error) {
            console.error(`Failed to process deployment ${deployment.id}:`, error);
          }
        } else {
          console.log('No pending deployments found');
        }
      } catch (error) {
        console.error('Error in polling loop:', error);
      }

      await this.pruneOldDeploymentsIfDue();

      // Wait before next poll
      await new Promise(resolve => setTimeout(resolve, this.pollInterval));
    }
  }

  private async pollForAgentRuns() {
    while (this.isRunning) {
      try {
        if (this.activeAgentRuns.size < this.maxConcurrentAgentRuns) {
          const run = await this.agentRuns.claimNext();
          if (run) {
            console.log(`🤖 Processing agent run: ${run.id}`);
            // process() records failures on the row; the catch is a backstop.
            const inFlight = this.agentRuns.process(run)
              .catch((error) => console.error(`Agent run ${run.id} crashed:`, error))
              .finally(() => this.activeAgentRuns.delete(inFlight));
            this.activeAgentRuns.add(inFlight);
            continue; // there may be more waiting
          }
        }
      } catch (error) {
        console.error('Error in agent run loop:', error);
      }
      await new Promise(resolve => setTimeout(resolve, this.agentPollInterval));
    }
  }

  // Retention rules live in the prune_deployments() SQL function
  // (supabase/migrations/20261206000000_deployments_retention.sql). Runs
  // between jobs, never during one, and fails open: until that migration
  // is applied the RPC just errors and nothing is deleted.
  private async pruneOldDeploymentsIfDue() {
    if (Date.now() - this.lastPruneAt < this.pruneInterval) return;
    this.lastPruneAt = Date.now();
    await this.prune('prune_deployments', 'deployment');
    // agent_runs hold users' chat text, so they're kept for a day only
    // (prune_agent_runs() in supabase/migrations/20261214000000_agent_runs.sql).
    await this.prune('prune_agent_runs', 'agent run');
  }

  private async prune(fn: string, label: string) {
    try {
      const { data, error } = await supabase.rpc(fn);
      if (error) {
        console.error(`Pruning ${label}s failed:`, error.message);
      } else if (data) {
        console.log(`🧹 Pruned ${data} old ${label} row(s)`);
      }
    } catch (error) {
      console.error(`Pruning ${label}s failed:`, error);
    }
  }

  stop() {
    console.log('🛑 Stopping deployment worker...');
    this.isRunning = false;
  }
}

// Handle graceful shutdown
process.on('SIGINT', () => {
  console.log('Received SIGINT, shutting down gracefully...');
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('Received SIGTERM, shutting down gracefully...');
  process.exit(0);
});

// Start the worker
const worker = new DeploymentWorker();
worker.start().catch(error => {
  console.error('Failed to start worker:', error);
  process.exit(1);
});
