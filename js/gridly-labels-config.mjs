export const mode = 'consumer';
export const origin = 'https://labels-stage.gridlygo.com';
export const googleEnvironment = 'production';

// The staging name resolves only on an operator-approved test network.
export function approvedLabelsOrigin(value) {
  return value==='https://labels-stage.gridlygo.com' ||
    /^https:\/\/[a-z0-9]{32}\.lambda-url\.us-east-1\.on\.aws$/.test(value);
}
