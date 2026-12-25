import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
	worker: {
		name: "futurevest-rabbit-hole",
		compatibilityDate: "2026-12-22",
		entrypoint: "src/index.ts",
		workersDev: false,
		observability: {
			logs: { enabled: true },
			traces: { enabled: true },
		},
		domains: [
			"futurevest.online",
			"www.futurevest.online",
		],
		triggers: [
			triggers.scheduled({
				schedule: "20 3 * * *",
			}),
			triggers.scheduled({
				schedule: "20 4 * * *",
			}),
			triggers.scheduled({
				schedule: "50 4 * * *",
			}),
			triggers.scheduled({
				schedule: "0 7 * * *",
			}),
		],
		env: {
			RABBIT_HOLE: bindings.kv({
				id: "9cf950510313490c986b819174b156f6",
			}),
			AI: bindings.ai({}),
		},
	},
});
