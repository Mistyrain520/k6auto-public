import { callSse } from '../capabilities/sse/caller.js';

export const options = {
	vus: 1,
	iterations: 1,
};

export default function () {
	const chunks = [];
	const result = callSse({
		url: __ENV.SSE_TEST_URL || 'http://127.0.0.1:18080/events',
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			'Authorization': 'Bearer local-test-secret',
		},
		body: {
			message: '继续故事',
		},
		timeout: '5s',
		group: 'sse.local',
		casename: 'sse_local_smoke',
		isNotLog: __ENV.SSE_IS_NOT_LOG === '1',
		captureEvents: true,
		requireTerminal: true,
		requireNonEmptyBody: true,
		stopWhen: event => event.data === '[DONE]',
		onEvent: event => {
			if (event.data !== '[DONE]') {
				chunks.push(JSON.parse(event.data).delta);
			}
		},
		reportMessage: () => chunks.join(''),
	});

	console.log(`SSE ok=${result.ok}, events=${result.meta.eventCount}, text=${chunks.join('')}`);
	if (!result.ok) {
		throw new Error(`${result.errorType}: ${result.error}`);
	}
}
