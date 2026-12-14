// Cheap heuristic tagging from the SST config text itself: deployments don't
// store repo-analysis signals, but the config already names every construct.
const CONSTRUCT_TAG_MAP: Record<string, string> = {
  'sst.aws.Bucket': 's3',
  'sst.aws.Nextjs': 'nextjs',
  'sst.aws.Postgres': 'postgres',
  'sst.aws.Dynamo': 'dynamodb',
  'sst.aws.Function': 'lambda',
  'sst.aws.Router': 'router',
  'sst.aws.StaticSite': 'static-site',
  'sst.aws.Queue': 'sqs',
  'sst.aws.Cron': 'cron',
};

export function deriveConfigTags(configText: string): string[] {
  const tags = new Set<string>();
  for (const [construct, tag] of Object.entries(CONSTRUCT_TAG_MAP)) {
    if (configText.includes(construct)) tags.add(tag);
  }
  return Array.from(tags);
}
