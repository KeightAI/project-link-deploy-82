import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Cloud, ExternalLink, Loader2, Plus, RotateCw, Trash2, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import {
  AWS_REGIONS, AwsConnection, DEFAULT_AWS_REGION, ROLE_ARN_PATTERN, SetupLink,
  deleteAwsConnection, getAwsSetupLink, isVerifying, listAwsConnections, startAwsConnection, verifyAwsConnection,
} from '@/services/awsConnections';

const POLL_INTERVAL_MS = 3000;

const StatusBadge = ({ connection }: { connection: AwsConnection }) => {
  if (connection.status === 'verified') {
    return <Badge className="bg-green-100 text-green-800 hover:bg-green-100"><CheckCircle2 className="h-3 w-3 mr-1" />Connected</Badge>;
  }
  if (connection.status === 'failed') {
    return <Badge className="bg-red-100 text-red-800 hover:bg-red-100"><XCircle className="h-3 w-3 mr-1" />Failed</Badge>;
  }
  if (isVerifying(connection)) {
    return <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100"><Loader2 className="h-3 w-3 mr-1 animate-spin" />Checking</Badge>;
  }
  return <Badge variant="secondary">Setup not finished</Badge>;
};

// The three setup steps for one connection: open AWS, paste the ARN, verify.
const SetupPanel = ({
  setup, connection, onVerify, onClose,
}: {
  setup: SetupLink;
  connection: AwsConnection | undefined;
  onVerify: (roleArn: string) => Promise<void>;
  onClose: () => void;
}) => {
  const [roleArn, setRoleArn] = useState(connection?.role_arn ?? '');
  const [submitting, setSubmitting] = useState(false);
  const arnValid = ROLE_ARN_PATTERN.test(roleArn.trim());
  const verifying = connection ? isVerifying(connection) : false;

  const submit = async () => {
    setSubmitting(true);
    try {
      await onVerify(roleArn.trim());
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="border-orange-200">
      <CardHeader>
        <CardTitle className="text-lg">Connect an AWS account</CardTitle>
        <CardDescription>
          Keight AI deploys into your account through a role you create. You keep control: delete the
          role's CloudFormation stack at any time to revoke access. Region: <strong>{setup.region}</strong>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-2">
          <p className="font-medium">1. Create the role in AWS</p>
          {setup.quickCreateUrl ? (
            <>
              <Button asChild className="bg-orange-600 hover:bg-orange-700">
                <a href={setup.quickCreateUrl} target="_blank" rel="noopener noreferrer">
                  Open in AWS <ExternalLink className="h-4 w-4 ml-2" />
                </a>
              </Button>
              <p className="text-sm text-gray-600">
                Sign in to the AWS account you want to deploy into. At the bottom of the page, tick
                "I acknowledge that AWS CloudFormation might create IAM resources", then click
                <strong> Create stack</strong>. It takes about a minute.
              </p>
            </>
          ) : (
            <p className="text-sm text-red-700">
              The setup link isn't configured on the server yet (AWS_ROLE_TEMPLATE_URL). Your ExternalId
              for this connection is <code className="bg-gray-100 px-1">{setup.externalId}</code>.
            </p>
          )}
        </div>

        <div className="space-y-2">
          <p className="font-medium">2. Paste the role ARN</p>
          <p className="text-sm text-gray-600">
            When the stack shows <strong>CREATE_COMPLETE</strong>, open its <strong>Outputs</strong> tab and copy <strong>RoleArn</strong>.
          </p>
          <Label htmlFor="role-arn" className="sr-only">Role ARN</Label>
          <Input
            id="role-arn"
            placeholder="arn:aws:iam::123456789012:role/KeightAIDeployRole"
            value={roleArn}
            onChange={(e) => setRoleArn(e.target.value)}
            className="font-mono text-sm"
          />
          {roleArn && !arnValid && (
            <p className="text-sm text-red-700">This doesn't look like a role ARN. It should start with arn:aws:iam:: and contain :role/.</p>
          )}
        </div>

        <div className="space-y-2">
          <p className="font-medium">3. Check the connection</p>
          {connection?.status === 'failed' && connection.error && (
            <p className="text-sm text-red-700 bg-red-50 rounded p-3">{connection.error}</p>
          )}
          {connection?.status === 'verified' ? (
            <p className="text-sm text-green-700">
              Connected to AWS account {connection.account_id}. You can now deploy into it.
            </p>
          ) : verifying ? (
            <p className="text-sm text-gray-600 flex items-center">
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              Checking the role… This usually takes a few seconds, longer if another deploy is running.
            </p>
          ) : null}
          <div className="flex gap-2">
            {connection?.status !== 'verified' && (
              <Button onClick={submit} disabled={!arnValid || submitting || verifying}>
                {submitting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
                {connection?.status === 'failed' ? 'Try again' : 'Check connection'}
              </Button>
            )}
            <Button variant="ghost" onClick={onClose}>
              {connection?.status === 'verified' ? 'Done' : 'Finish later'}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
};

const AwsConnections = () => {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [connections, setConnections] = useState<AwsConnection[]>([]);
  const [loading, setLoading] = useState(true);
  const [region, setRegion] = useState(DEFAULT_AWS_REGION);
  const [starting, setStarting] = useState(false);
  const [setup, setSetup] = useState<SetupLink | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AwsConnection | null>(null);

  const refresh = useCallback(async () => {
    try {
      setConnections(await listAwsConnections());
    } catch (error) {
      toast({ title: 'Could not load AWS accounts', description: (error as Error).message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!authLoading && !user) navigate('/auth');
    else if (user) refresh();
  }, [user, authLoading, navigate, refresh]);

  // While any connection is being checked by the worker, keep reloading.
  const anyVerifying = connections.some(isVerifying);
  useEffect(() => {
    if (!anyVerifying) return;
    const interval = window.setInterval(refresh, POLL_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [anyVerifying, refresh]);

  const start = async () => {
    setStarting(true);
    try {
      const link = await startAwsConnection(region);
      setSetup(link);
      await refresh();
    } catch (error) {
      toast({ title: 'Could not start the connection', description: (error as Error).message, variant: 'destructive' });
    } finally {
      setStarting(false);
    }
  };

  const resume = async (connection: AwsConnection) => {
    try {
      setSetup(await getAwsSetupLink(connection.id));
    } catch (error) {
      toast({ title: 'Could not open the setup', description: (error as Error).message, variant: 'destructive' });
    }
  };

  const verify = async (connectionId: string, roleArn: string) => {
    try {
      await verifyAwsConnection(connectionId, roleArn);
      await refresh();
    } catch (error) {
      toast({ title: 'Could not check the connection', description: (error as Error).message, variant: 'destructive' });
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await deleteAwsConnection(pendingDelete.id);
      if (setup?.connectionId === pendingDelete.id) setSetup(null);
      await refresh();
    } catch (error) {
      toast({ title: 'Could not remove the account', description: (error as Error).message, variant: 'destructive' });
    } finally {
      setPendingDelete(null);
    }
  };

  const setupConnection = setup ? connections.find((c) => c.id === setup.connectionId) : undefined;

  if (authLoading || loading) {
    return <div className="min-h-screen flex items-center justify-center text-lg">Loading...</div>;
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white shadow">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex items-center gap-4">
          <Button variant="ghost" size="sm" onClick={() => navigate('/dashboard')}>
            <ArrowLeft className="h-4 w-4 mr-1" /> Projects
          </Button>
          <h1 className="text-3xl font-bold text-gray-900">AWS accounts</h1>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {setup ? (
          <SetupPanel
            key={setup.connectionId}
            setup={setup}
            connection={setupConnection}
            onVerify={(arn) => verify(setup.connectionId, arn)}
            onClose={() => setSetup(null)}
          />
        ) : (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Connect an AWS account</CardTitle>
              <CardDescription>Your apps are deployed into this account, and AWS bills you directly.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-end gap-4">
              <div className="space-y-2">
                <Label>Default region for deploys</Label>
                <Select value={region} onValueChange={setRegion}>
                  <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {AWS_REGIONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <Button onClick={start} disabled={starting} className="bg-orange-600 hover:bg-orange-700">
                {starting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Plus className="h-4 w-4 mr-2" />}
                Connect AWS account
              </Button>
            </CardContent>
          </Card>
        )}

        <div className="space-y-3">
          <h2 className="text-lg font-semibold text-gray-900">Your accounts</h2>
          {connections.length === 0 ? (
            <p className="text-gray-500">No AWS accounts connected yet.</p>
          ) : (
            connections.map((c) => (
              <Card key={c.id}>
                <CardContent className="py-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <Cloud className="h-4 w-4 text-gray-500" />
                      <span className="font-medium">
                        {c.account_id ? `AWS account ${c.account_id}` : 'AWS account (not verified yet)'}
                      </span>
                      <StatusBadge connection={c} />
                    </div>
                    <p className="text-sm text-gray-500">
                      Region {c.region}
                      {c.role_arn ? <> · <span className="font-mono break-all">{c.role_arn}</span></> : null}
                    </p>
                    {c.status === 'failed' && c.error && (
                      <p className="text-sm text-red-700">{c.error}</p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {c.status !== 'verified' && !isVerifying(c) && setup?.connectionId !== c.id && (
                      <Button variant="outline" size="sm" onClick={() => resume(c)}>
                        <RotateCw className="h-4 w-4 mr-1" />
                        {c.status === 'failed' ? 'Fix' : 'Continue setup'}
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => setPendingDelete(c)} aria-label="Remove account">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      </main>

      <AlertDialog open={!!pendingDelete} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this AWS account?</AlertDialogTitle>
            <AlertDialogDescription>
              Keight AI will stop deploying into it. This doesn't delete anything in AWS: apps already
              deployed keep running, and the role stays until you delete the <strong>keight-ai-connect</strong> stack
              in CloudFormation.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-red-600 hover:bg-red-700">Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default AwsConnections;
