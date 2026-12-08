import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/hooks/useAuth';
import ProjectCard from '@/components/ProjectCard';
import ProjectForm from '@/components/ProjectForm';
import { Plus, LogOut, Zap, Cloud } from 'lucide-react';
import { ToastAction } from '@/components/ui/toast';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AwsConnection, edgeFunctionErrorMessage, listAwsConnections } from '@/services/awsConnections';

interface Project {
  id: string;
  name: string;
  description: string | null;
  github_repo_url: string | null;
  github_repo_id: string | null;
  branch_name: string | null;
  is_deployed: boolean | null;
  deployed_url: string | null;
  created_at: string;
  git_provider?: string | null;
}

interface Deployment {
  id: string;
  repo_url: string;
  status: string;
  deployed_url: string | null;
  created_at: string;
}

const IN_PROGRESS_STATUSES = ['pending', 'cloning', 'installing', 'preparing', 'deploying'];
const DEPLOYMENT_POLL_INTERVAL_MS = 10000;

const Dashboard = () => {
  const [projects, setProjects] = useState<Project[]>([]);
  const [deployments, setDeployments] = useState<{ [key: string]: string }>({});
  // repo_url -> URL from the most recent completed deployment that reported one
  const [latestDeployedUrls, setLatestDeployedUrls] = useState<{ [key: string]: string }>({});
  const [loading, setLoading] = useState(true);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [awsConnections, setAwsConnections] = useState<AwsConnection[]>([]);
  // Project waiting for the user to pick which AWS account to deploy into.
  const [deployChoice, setDeployChoice] = useState<{ project: Project; connectionId: string } | null>(null);
  const { user, loading: authLoading, signOut } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  useEffect(() => {
    if (!authLoading && !user) {
      navigate('/auth');
    } else if (user) {
      fetchProjects();
      listAwsConnections().then(setAwsConnections).catch((error) => {
        console.error('Error fetching AWS connections:', error);
      });
    }
  }, [user, authLoading, navigate]);

  const fetchProjects = async () => {
    try {
      const { data, error } = await supabase
        .from('projects')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      setProjects(data || []);
      
      // Fetch deployment status for each project
      await fetchDeploymentStatuses(data || []);
    } catch (error: any) {
      toast({
        title: "Error",
        description: "Failed to fetch projects",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const fetchDeploymentStatuses = async (projectList: Project[]) => {
    try {
      // Get the latest deployment for each project's repo URL
      const repoUrls = projectList
        .filter(p => p.github_repo_url)
        .map(p => p.github_repo_url);

      if (repoUrls.length === 0) return;

      const { data: deploymentsData, error } = await supabase
        .from('deployments')
        .select('repo_url, status, deployed_url, created_at')
        .in('repo_url', repoUrls)
        .eq('job_type', 'deploy') // exclude config-validation jobs from the deploy status shown here
        .order('created_at', { ascending: false });

      if (error) throw error;

      // Rows are newest first, so the first one seen per repo is the latest.
      const statusMap: { [key: string]: string } = {};
      // Only the latest *completed* deployment decides the URL: if it has none
      // recorded, fall back to the project's own deployed_url rather than to
      // an older deployment, whose URL may be out of date.
      const urlMap: { [key: string]: string } = {};
      const seenCompleted = new Set<string>();
      deploymentsData?.forEach((deployment: Deployment) => {
        if (!statusMap[deployment.repo_url]) {
          statusMap[deployment.repo_url] = deployment.status;
        }
        if (deployment.status === 'completed' && !seenCompleted.has(deployment.repo_url)) {
          seenCompleted.add(deployment.repo_url);
          if (deployment.deployed_url) urlMap[deployment.repo_url] = deployment.deployed_url;
        }
      });

      setDeployments(statusMap);
      setLatestDeployedUrls(urlMap);
    } catch (error: any) {
      console.error('Error fetching deployment statuses:', error);
    }
  };

  // While any deployment is still running, keep refreshing so the status
  // badge and the Live App link update without a page reload.
  const hasDeploymentInProgress = Object.values(deployments).some((status) =>
    IN_PROGRESS_STATUSES.includes(status)
  );
  useEffect(() => {
    if (!hasDeploymentInProgress) return;
    const interval = window.setInterval(() => fetchDeploymentStatuses(projects), DEPLOYMENT_POLL_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [hasDeploymentInProgress, projects]);

  const handleCreateProject = async (projectData: {
    name: string;
    description: string;
    github_repo_url: string;
    github_repo_id: string;
    branch_name: string;
    is_deployed: boolean;
    git_provider: string;
  }) => {
    try {
      const { error } = await supabase
        .from('projects')
        .insert([{ ...projectData, user_id: user?.id }]);

      if (error) throw error;

      toast({
        title: "Success",
        description: "Project created successfully",
      });

      setIsFormOpen(false);
      fetchProjects();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    }
  };

  const handleUpdateProject = async (projectData: {
    name: string;
    description: string;
    github_repo_url: string;
    github_repo_id: string;
    branch_name: string;
    is_deployed: boolean;
    git_provider: string;
  }) => {
    if (!editingProject) return;

    try {
      const { error } = await supabase
        .from('projects')
        .update({ ...projectData, updated_at: new Date().toISOString() })
        .eq('id', editingProject.id);

      if (error) throw error;

      toast({
        title: "Success",
        description: "Project updated successfully",
      });

      setIsFormOpen(false);
      setEditingProject(null);
      fetchProjects();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    }
  };

  const handleDeleteProject = async (id: string) => {
    try {
      const { error } = await supabase
        .from('projects')
        .delete()
        .eq('id', id);

      if (error) throw error;

      toast({
        title: "Success",
        description: "Project deleted successfully",
      });

      fetchProjects();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    }
  };

  const handleEdit = (project: Project) => {
    setEditingProject(project);
    setIsFormOpen(true);
  };

  const verifiedConnections = awsConnections.filter((c) => c.status === 'verified');
  const connectionLabel = (c: AwsConnection) => `AWS account ${c.account_id} (${c.region})`;

  // Deploy target: the user's only verified AWS account, or a choice between
  // several. With none, the request goes without one: the server either
  // uses the temporary platform-account fallback or answers 400 with a
  // message, shown with a link to connect an account.
  const handleDeployProject = (project: Project) => {
    if (verifiedConnections.length > 1) {
      setDeployChoice({ project, connectionId: verifiedConnections[0].id });
      return;
    }
    startDeployment(project, verifiedConnections[0]?.id ?? null);
  };

  const startDeployment = async (project: Project, awsConnectionId: string | null) => {
    try {
      console.log('Starting deployment for project:', project.name);
      
      const { data, error } = await supabase.functions.invoke('deploy-project', {
        body: {
          repoUrl: project.github_repo_url,
          branch: project.branch_name || 'main',
          stage: 'production',
          ...(awsConnectionId ? { awsConnectionId } : {}),
        }
      });

      if (error) {
        console.error('Supabase function error:', error);
        throw new Error(await edgeFunctionErrorMessage(error));
      }

      console.log('Deployment response:', data);
      
      const target = verifiedConnections.find((c) => c.id === awsConnectionId);
      toast({
        title: "Success",
        description: target
          ? `Deployment started into ${connectionLabel(target)}.`
          : "Deployment started successfully! Your project is being processed.",
      });

      // Refresh deployment statuses after starting deployment
      fetchDeploymentStatuses(projects);

    } catch (error: any) {
      console.error('Deployment error:', error);
      toast({
        title: "Error",
        description: error.message || "Deployment failed",
        variant: "destructive",
        action: verifiedConnections.length === 0
          ? <ToastAction altText="Connect AWS account" onClick={() => navigate('/aws-connections')}>Connect AWS</ToastAction>
          : undefined,
      });
    }
  };

  const handleSignOut = async () => {
    await signOut();
    navigate('/auth');
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-lg">Loading...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white shadow">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center py-6">
            <h1 className="text-3xl font-bold text-gray-900">My Projects</h1>
            <div className="flex gap-4">
              <Button onClick={() => setIsFormOpen(true)} className="bg-orange-600 hover:bg-orange-700">
                <Plus className="h-4 w-4 mr-2" />
                Add Project
              </Button>
              <Button variant="outline" onClick={() => navigate('/aws-connections')}>
                <Cloud className="h-4 w-4 mr-2" />
                AWS accounts
              </Button>
              <Button variant="outline" onClick={handleSignOut}>
                <LogOut className="h-4 w-4 mr-2" />
                Sign Out
              </Button>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {projects.length === 0 ? (
          <div className="text-center py-12">
            <h2 className="text-xl font-semibold text-gray-600 mb-4">
              No deployments yet
            </h2>
            <p className="text-gray-500 mb-6">
              Connect your first repository to get started
            </p>
            <Button onClick={() => setIsFormOpen(true)} className="bg-orange-600 hover:bg-orange-700">
              <Plus className="h-4 w-4 mr-2" />
              Add Project
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {projects.map((project) => (
              <ProjectCard
                key={project.id}
                project={
                  project.github_repo_url && latestDeployedUrls[project.github_repo_url]
                    ? { ...project, deployed_url: latestDeployedUrls[project.github_repo_url] }
                    : project
                }
                onEdit={handleEdit}
                onDelete={handleDeleteProject}
                onDeploy={handleDeployProject}
                deploymentStatus={project.github_repo_url ? deployments[project.github_repo_url] : null}
              />
            ))}
          </div>
        )}
      </main>

      <Dialog open={!!deployChoice} onOpenChange={(open) => !open && setDeployChoice(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Deploy {deployChoice?.project.name}</DialogTitle>
            <DialogDescription>Choose the AWS account to deploy into.</DialogDescription>
          </DialogHeader>
          <Select
            value={deployChoice?.connectionId}
            onValueChange={(connectionId) => deployChoice && setDeployChoice({ ...deployChoice, connectionId })}
          >
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {verifiedConnections.map((c) => (
                <SelectItem key={c.id} value={c.id}>{connectionLabel(c)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeployChoice(null)}>Cancel</Button>
            <Button
              className="bg-orange-600 hover:bg-orange-700"
              onClick={() => {
                if (!deployChoice) return;
                startDeployment(deployChoice.project, deployChoice.connectionId);
                setDeployChoice(null);
              }}
            >
              Deploy
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ProjectForm
        isOpen={isFormOpen}
        onClose={() => {
          setIsFormOpen(false);
          setEditingProject(null);
        }}
        onSubmit={editingProject ? handleUpdateProject : handleCreateProject}
        project={editingProject}
      />
      
      {/* Floating Deployment Wizard Button */}
      <div className="fixed bottom-6 right-6 z-50">
        <Button
          onClick={() => navigate('/deployment-wizard')}
          className="bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 text-white shadow-lg hover:shadow-xl transition-all duration-200 rounded-full px-8 py-6 text-lg flex items-center gap-2"
        >
          <Zap className="h-6 w-6" />
          Deployment Wizard
        </Button>
      </div>
    </div>
  );
};

export default Dashboard;
