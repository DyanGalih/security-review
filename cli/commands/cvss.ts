import { scoreCvss4, CvssVectorError, type Cvss4Result } from '../../core/cvss.js';

/**
 * `security-review cvss <vector> [--json]`. Error text is fixed or comes from CvssVectorError,
 * whose messages never contain input text; nothing the user typed is printed back.
 */
export function executeCvssCommand(args: string[], score: (vector: string) => Cvss4Result = scoreCvss4): void {
  const fail = (message: string): never => {
    console.error(`[cvss error]: ${message}`);
    return process.exit(1);
  };

  let json = false;
  const vectors: string[] = [];
  for (const arg of args) {
    if (arg === '--json') json = true;
    else if (arg.startsWith('-')) fail('unknown option');
    else vectors.push(arg);
  }
  if (vectors.length !== 1) fail('expected exactly one vector');

  let result: Cvss4Result;
  try {
    result = score(vectors[0]);
  } catch (err: unknown) {
    return fail(err instanceof CvssVectorError ? err.message : 'internal scoring error');
  }

  if (json) {
    console.log(JSON.stringify(result));
    return;
  }
  console.log(`Score: ${result.score.toFixed(1)} (${result.rating}, ${result.nomenclature})`);
  console.log(result.vector);
}
