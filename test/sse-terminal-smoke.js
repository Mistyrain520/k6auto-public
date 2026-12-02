import http from 'k6/http';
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

function call(baseUrl, path, options) {
	return callSse({
		url: `${baseUrl}${path}`,
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
		},
		body: {
			path,
		},
		timeout: '5s',
		group: 'sse.terminal',
		casename: options.casename,
		captureEvents: true,
		...options,
	});
}

export default function () {
	const baseUrl = __ENV.SSE_TEST_URL || 'http://127.0.0.1:18080';
	const done = call(baseUrl, '/done', {
		casename: 'sse_terminal_done',
		requireTerminal: true,
		stopWhen: event => String(event.name || '').toLowerCase() === 'done',
		reportMessage: '已聚合的 done 正文',
	});
	assert(done.ok === true, 'done application event should succeed');
	assert(done.errorEvent === null, 'done should not create errorEvent');
	assert(done.retryable === false, 'done should not expose retryable=true');
	assert(
		done.report.description.includes('已聚合的 done 正文'),
		'done report should keep the aggregated body',
	);
	assert(
		!done.report.description.includes('DONE_RAW_ONLY'),
		'done raw event should not be duplicated into Allure',
	);

	const error = call(baseUrl, '/error', {
		casename: 'sse_terminal_error',
		requireTerminal: true,
	});
	assert(error.ok === false, 'error application event should fail');
	assert(error.errorType === 'application_error', 'error type should be application_error');
	assert(error.retryable === true, 'retryable=true should be exposed');
	assert(error.errorEvent && error.errorEvent.name === 'error', 'errorEvent should preserve its name');
	assert(
		String(error.errorEvent.data).includes('"code":32011'),
		'errorEvent should preserve the raw data',
	);
	assert(
		error.report.description.includes('### SSE 错误消息'),
		'Allure description should include the error section',
	);
	assert(
		error.report.description.includes('The story engine returned an invalid response.'),
		'Allure description should include the server error message',
	);
	assert(
		error.report.description.includes('"retryable":true'),
		'Allure description should include the full raw error event',
	);

	const ordinary = call(baseUrl, '/message-with-code', {
		casename: 'sse_terminal_message_with_code',
	});
	assert(ordinary.ok === true, 'ordinary message should ignore embedded code/message');
	assert(ordinary.errorEvent === null, 'ordinary message should not create errorEvent');
	assert(
		!ordinary.report.description.includes('### SSE 错误消息'),
		'ordinary message should not add the error section',
	);

	const stats = http.get(`${baseUrl}/stats`);
	assert(stats.status === 200, 'stats endpoint should be available');
	assert(stats.json().error === 1, 'error request should not be retried automatically');

	console.log('SSE terminal smoke passed: done, error and ordinary message');
}
