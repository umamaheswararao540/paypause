import { createC2pa, Reader } from '../vendor/c2pa.js';
let sdk;
export async function checkC2pa(file) {
  sdk ||= createC2pa();
  const reader = await Reader.fromBlob(await sdk, file.type, file);
  if (!reader) return 'No C2PA signature found. That does not mean it is fake: it could not be verified.';
  try {
    const store = await reader.manifestStore();
    const m = await reader.activeManifest();
    const state = store.validation_state || 'unknown';
    const by = m?.signature_info?.issuer || 'unknown';
    const tool = m?.claim_generator_info?.[0]?.name || m?.claim_generator || 'unknown';
    const ai = JSON.stringify(m || {}).includes('trainedAlgorithmicMedia');
    const head = state === 'Invalid' ? 'The signature does not match: the file may have been changed.'
      : state === 'Trusted' ? 'C2PA signature found, from a trusted signer.'
      : 'C2PA signature found, but this app has not confirmed who signed it.';
    return `${head} Signed by: ${by}. Tool: ${tool}.${ai ? ' The file says it was made with AI.' : ''} This does not mean what is said in it is true.`;
  } finally { await reader.free(); }
}
