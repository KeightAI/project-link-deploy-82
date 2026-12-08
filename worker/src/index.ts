
// Must be the first import: it loads .env, then removes secrets from
// process.env so no child process can inherit them.
import { secrets } from './secrets';
import { createClient } from '@supabase/supabase-js';
import { DeploymentProcessor } from './deploymentProcessor';
import * as http from 'http';

const supabaseUrl = secrets.supabaseUrl;
const supabaseServiceKey = secrets.supabaseServiceRoleKey;

if (!supabaseUrl || !supabaseServiceKey) {
  console.error('Missing required environment variables: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseServiceKey);

class DeploymentWorker {
  private processor: DeploymentProcessor;
  private isRunning = false;
  private pollInterval = 10000; // 10 seconds
  private pruneInterval = 60 * 60 * 1000; // 1 hour
  private lastPruneAt = 0;

  constructor() {
    this.processor = new DeploymentProcessor(supabase);
  }

  async start() {
    console.log('🚀 Deployment worker starting...');
    this.isRunning = true;
    
    // Start health check server
    this.startHealthServer();
    
    // Start the main polling loop
    this.pollForDeployments();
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
            await this.processor.processDeployment(deployment);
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

  // Retention rules live in the prune_deployments() SQL function
  // (supabase/migrations/20261206000000_deployments_retention.sql). Runs
  // between jobs, never during one, and fails open: until that migration
  // is applied the RPC just errors and nothing is deleted.
  private async pruneOldDeploymentsIfDue() {
    if (Date.now() - this.lastPruneAt < this.pruneInterval) return;
    this.lastPruneAt = Date.now();
    try {
      const { data, error } = await supabase.rpc('prune_deployments');
      if (error) {
        console.error('Deployment pruning failed:', error.message);
      } else if (data) {
        console.log(`🧹 Pruned ${data} old deployment row(s)`);
      }
    } catch (error) {
      console.error('Deployment pruning failed:', error);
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
