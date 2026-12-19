// One message bus for the whole app. Two implementations with the SAME topics and payloads:
//  - AwsTransport  ("Live AWS"):  Cognito guest creds → SigV4 WSS → AWS IoT Core MQTT
//  - LocalTransport ("Local demo mode"): BroadcastChannel between tabs of this browser, verifier runs in-browser
// The app picks AWS when VITE_IDENTITY_POOL_ID + VITE_IOT_ENDPOINT are set, and falls back to Local
// automatically if the AWS connection fails, so the demo is never dead.

export type Mode = 'aws' | 'local';
export type Status = 'connecting' | 'connected' | 'offline' | 'error';
export type Handler = (topic: string, payload: any | null) => void;

export interface Transport {
  readonly mode: Mode;
  status: Status;
  detail: string;
  publish(topic: string, payload: object | null, opts?: { retain?: boolean }): Promise<void>;
  subscribe(filter: string, h: Handler): () => void;
  onStatus(cb: () => void): () => void;
  close(): void;
}

export const env = {
  region: (import.meta.env.VITE_AWS_REGION as string | undefined) || 'ap-south-1',
  identityPoolId: (import.meta.env.VITE_IDENTITY_POOL_ID as string | undefined) || '',
  iotEndpoint: (import.meta.env.VITE_IOT_ENDPOINT as string | undefined) || '',
};

export const awsConfigured = () => !!(env.identityPoolId && env.iotEndpoint);
