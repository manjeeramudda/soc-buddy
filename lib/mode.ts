/**
 * Deployment mode flags. Unset on an analyst's laptop, so local behaviour is
 * unchanged; the hosted demo builds (AWS, Vercel) set them.
 *
 *  - SOC_HOSTED=1:    running as a hosted deployment (several instances,
 *                     so per-process counters are hidden).
 *  - SOC_READ_ONLY=1: no containment and no Sumo comments. Test traffic on a
 *                     hosted URL can't change anything.
 */
import "server-only";

export const hosted = () => process.env.SOC_HOSTED === "1";
export const readOnly = () => process.env.SOC_READ_ONLY === "1";

export const READ_ONLY_MESSAGE = "SOC Buddy is read-only in this deployment";
