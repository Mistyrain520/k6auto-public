// OpenAI-compatible LLM connection and reusable model profiles.
// API keys stay in runtime environment variables and are never stored here.

export const llmConfigs = {
	deepseek: {
		enabled: true,
		baseUrl: 'https://api.deepseek.com',
		path: '/v1/chat/completions',
		apiKeyEnv: 'DEEPSEEK_API_KEY',
		timeout: '180s',
		structuredOutputMode: 'prompt_only',

		request: {
			maxRetries: 1,
			retryDelayMs: 1000,
		},

		profiles: {
			userSimulator: {
				model: 'deepseek-chat',
				temperature: 0.8,
				maxOutputTokens: 800,
				stream: false,
			},
			summarizer: {
				model: 'deepseek-chat',
				temperature: 0.2,
				maxOutputTokens: 1200,
				stream: false,
			},
			jsonGenerator: {
				model: 'deepseek-chat',
				temperature: 0.2,
				maxOutputTokens: 1200,
				stream: false,
			},
		},

		limits: {
			maxCallsPerEpisode: 200,
			maxInputChars: 30000,
			maxOutputCharsPerCall: 5000,
		},

		logging: {
			capturePrompt: false,
			captureCompletion: false,
			captureUsage: true,
		},
	},
};

export const defaultLlmOptions = llmConfigs.deepseek;
