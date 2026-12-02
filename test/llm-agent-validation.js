import {
	callLlmAgent,
	createLlmAgent,
	describeLlmAgent,
	validateLlmAgent,
} from '../capabilities/llm/index.js';

export const options = {
	vus: 1,
	iterations: 1,
};

function expectConfigError(action, label) {
	try {
		action();
	} catch (error) {
		if (error && error.type === 'config_error') {
			return;
		}
		throw new Error(`${label}: unexpected error ${error && error.message ? error.message : error}`);
	}
	throw new Error(`${label}: expected config_error`);
}

export default function () {
	const chatAgent = createLlmAgent({
		name: 'generic.chat',
		systemPrompt: 'You are a concise test assistant.',
		llmProfile: 'userSimulator',
		metadata: {
			purpose: 'validation',
		},
	});
	const summaryAgent = createLlmAgent({
		name: 'generic.summarizer',
		systemPrompt: 'You summarize test output.',
		llmProfile: 'summarizer',
	});

	const chat = validateLlmAgent(chatAgent);
	const summary = validateLlmAgent(summaryAgent);
	if (!chat.profile.model || !summary.profile.model) {
		throw new Error('Agent profile model was not resolved');
	}

	const snapshot = describeLlmAgent(chatAgent);
	if (snapshot.name !== chatAgent.name || snapshot.llmProfile !== chatAgent.llmProfile) {
		throw new Error('Agent snapshot does not preserve role identity');
	}

	expectConfigError(() => createLlmAgent({
		systemPrompt: 'missing name',
		llmProfile: 'userSimulator',
	}), 'missing agent name');
	expectConfigError(() => createLlmAgent({
		name: 'missing.prompt',
		llmProfile: 'userSimulator',
	}), 'missing agent systemPrompt');
	expectConfigError(() => createLlmAgent({
		name: 'missing.profile',
		systemPrompt: 'missing profile',
	}), 'missing agent llmProfile');
	expectConfigError(() => validateLlmAgent(createLlmAgent({
		name: 'unknown.profile',
		systemPrompt: 'unknown profile',
		llmProfile: 'notConfigured',
	})), 'unknown agent llmProfile');
	expectConfigError(() => callLlmAgent(chatAgent, {
		messages: [
			{ role: 'system', content: 'duplicate system message' },
		],
		isNotLog: true,
	}), 'duplicate system role');

	console.log(`agent validation passed: ${chatAgent.name}, ${summaryAgent.name}`);
}
