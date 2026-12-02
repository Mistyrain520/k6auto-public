import { buildLlmAssertions } from '../capabilities/llm/assertions.js';
import { buildSseAssertions } from '../capabilities/sse/assertions.js';

export const options = {
	vus: 1,
	iterations: 1,
};

export default function () {
	const llmSteps = buildLlmAssertions({
		res: { status: 200 },
		result: {
			content: '有效回复',
			model: 'deepseek-chat',
			finishReason: 'stop',
		},
		profile: { model: 'deepseek-chat' },
		jsonError: null,
	});
	const llmErrorSteps = buildLlmAssertions({
		res: { status: 500 },
		result: null,
		error: new Error('upstream failed'),
	});
	const llmJsonSteps = buildLlmAssertions({
		res: { status: 200 },
		result: {
			content: '{"ok":true}',
			model: 'deepseek-chat',
			finishReason: 'stop',
		},
		profile: { model: 'deepseek-chat' },
		json: { ok: true },
		jsonError: null,
	});
	const sseSteps = buildSseAssertions({
		result: {
			res: { status: 200, body: '完整流式回复' },
			events: [{ data: 'a' }],
			meta: { eventCount: 1, completed: true, terminalReason: 'stop_condition' },
			error: '',
		},
		requireTerminal: true,
		requireNonEmptyBody: true,
	});
	const incompleteSteps = buildSseAssertions({
		result: {
			res: { status: 200, body: '部分回复' },
			events: [{ data: 'a' }],
			meta: { eventCount: 1, completed: false, terminalReason: 'incomplete_stream' },
			error: 'incomplete',
		},
		requireTerminal: true,
	});

	const passed = llmSteps.every(step => step.status === 'passed') &&
		!llmSteps.some(step => step.name.includes('JSON')) &&
		llmJsonSteps.every(step => step.status === 'passed') &&
		llmErrorSteps.some(step => step.status === 'broken') &&
		sseSteps.every(step => step.status === 'passed') &&
		incompleteSteps.some(step => step.status === 'broken');
	console.log(`capability assertion smoke passed=${passed}`);
	if (!passed) {
		throw new Error('capability assertion smoke failed');
	}
}
