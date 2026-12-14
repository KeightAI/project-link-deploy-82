import type { EvalScenario } from '../types';
import { apiLambda } from './apiLambda';
import { followUpAddQueue } from './followUpAddQueue';
import { s3Upload } from './s3Upload';
import { staticSite } from './staticSite';

// Starter set from the first-step sprint item. Add a scenario per file and
// list it here.
export const scenarios: EvalScenario[] = [apiLambda, staticSite, s3Upload, followUpAddQueue];
