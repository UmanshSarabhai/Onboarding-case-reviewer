import { buildApp } from "./app";
import { STUB_FAILURE_CONFIG } from "./modules/orchestration/failure-policy";
import { createReviewWorkflow } from "./modules/orchestration/review-workflow";
import { recoverExecutions } from "./modules/orchestration/startup-recovery";
import { createPool, requireEnv } from "./persistence/db";
import { llmProviderFromEnv } from "./providers/llm/llm-provider";

const pool = createPool(requireEnv("DATABASE_URL"));
const workflow = createReviewWorkflow(pool, {}, llmProviderFromEnv() ? {} : STUB_FAILURE_CONFIG);
const app = buildApp(pool, { logger: true, workflow });
app.addHook("onClose", () => pool.end());

// Recovery must finish before the server accepts requests; this process has not started any workflow yet.
const recovered = await recoverExecutions(pool, workflow);
app.log.info(recovered, "Startup recovery finished");

await app.listen({ port: Number(process.env.PORT ?? 3001), host: "127.0.0.1" });
