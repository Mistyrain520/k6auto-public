import { callSse } from '../capabilities/sse/caller.js';

export const options = {
	vus: 1,
	iterations: 1,
};

function assert(condition, message) {
	if (!condition) {
		throw new Error(message);
	}
}

function readStream(baseUrl, path) {
	const eventNames = [];
	const texts = [];
	let doneData = '';
	const result = callSse({
		url: `${baseUrl}${path}`,
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
		},
		body: {
			message: 'reproduce eof',
		},
		timeout: '5s',
		group: 'sse.eof',
		casename: `sse_eof_${path.slice(1).replace(/-/g, '_')}`,
		isNotLog: true,
		captureEvents: true,
		maxEvents: 10,
		requireTerminal: true,
		stopWhen: event => String(event.name || '').toLowerCase() === 'done',
		onEvent: event => {
			const eventName = String(event.name || '');
			eventNames.push(eventName);
			if (eventName.toLowerCase() === 'done') {
				doneData = String(event.data || '');
			}
			try {
				const data = JSON.parse(String(event.data || ''));
				if (data.text) {
					texts.push(data.text);
				}
			} catch (error) {
				// The done event is JSON, but parsing is not required for this test.
			}
		},
		reportMessage: () => texts.join(''),
	});
	console.log(`${path}: names=${eventNames.join(',')}, events=${result.meta.eventCount}`);
	console.log(`${path}: ok=${result.ok}, terminal=${result.meta.terminalReason}, error=${result.error}`);
	return {
		result,
		eventNames,
		content: texts.join(''),
		doneData,
	};
}

export default function () {
	const baseUrl = __ENV.SSE_EOF_TEST_URL || 'http://127.0.0.1:18081';
	const normal = readStream(baseUrl, '/normal');
	const missingBlankLine = readStream(baseUrl, '/missing-final-blank-line');

	assert(normal.result.ok === true, 'Normal SSE stream should be complete');
	assert(normal.result.meta.completed === true, 'Normal SSE stream should close by stop condition');
	assert(normal.eventNames.join(',') === 'meta,delta,done', 'Normal SSE should receive meta, delta, done');
	assert(normal.doneData.includes('local-request'), 'Normal SSE should receive done data');

	assert(missingBlankLine.result.res.status === 200, 'Missing-blank stream should still return HTTP 200');
	assert(missingBlankLine.content === 'local stream', 'Missing-blank stream should preserve delta content');
	assert(missingBlankLine.result.ok === true, 'Fixed SSE client should complete missing-blank stream');
	assert(
		missingBlankLine.result.meta.completed === true,
		'Fixed SSE client should stop missing-blank stream at done',
	);
	assert(
		missingBlankLine.eventNames.join(',') === 'meta,delta,done',
		'Fixed SSE client should deliver meta, delta, done without a final blank line',
	);
	assert(missingBlankLine.doneData.includes('local-request'), 'Fixed SSE client should receive done data');

	console.log('SSE EOF flush fix confirmed: done event is delivered without a final blank line');
}
