/**
 * Number of recent log lines kept per tunnel. Main and the renderer each keep their own ring buffer,
 * and both must use this value so they retain the same lines.
 */
export const TUNNEL_LOG_BUFFER_SIZE = 200;
