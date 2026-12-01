export const mode = 'consumer';
export const origin = 'https://nhwhkbkludzkuyxmkkcj.supabase.co/functions/v1/gridly-labels-stage';
export const googleEnvironment = 'production';

// The managed HTTPS stage requires a handset-bound lease and signed tiles.
export function approvedLabelsOrigin(value) {
  return value==='https://nhwhkbkludzkuyxmkkcj.supabase.co/functions/v1/gridly-labels-stage' ||
    /^https:\/\/[a-z0-9]{32}\.lambda-url\.us-east-1\.on\.aws$/.test(value);
}
