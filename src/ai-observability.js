import { posthog, flushAnalytics } from './mcp-server.js';

export { flushAnalytics };

// Sends one line to PostHog Logs, without waiting on delivery. Counts only: no room content.
export function logAgentReview({ agentCount, failedCount, durationMs }) {
  try {
    posthog?.logger[failedCount ? 'warn' : 'info']('agent review finished', {
      agent_count: agentCount, failed_count: failedCount, duration_ms: durationMs,
    });
  } catch {
    // Logging must never fail the review it describes.
  }
}

// Queues an AI Observability event without waiting on delivery. There are no user
// accounts on the local host, so events are sent without a distinct id.
export function captureAi(event, properties) {
  try {
    posthog?.captureAi({ event, properties });
  } catch {
    // Analytics must never fail the model call it describes.
  }
}
