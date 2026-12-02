import {
	buildHttpRequestReport,
	httpRequestToCurl,
} from '../tool/requestReport.js';

export const options = {
	vus: 1,
	iterations: 1,
};

function assert(condition, message) {
	if (!condition) {
		throw new Error(message);
	}
}

export default function () {
	const headers = {
		'Authorization': 'Bearer llm-secret',
		'token': 'business-token',
		'Content-Type': 'application/json',
	};
	const body = JSON.stringify({
		password: 'body-secret',
		message: 'hello',
	});

	const plainCurl = httpRequestToCurl('POST', 'https://example.test/api', headers, body);
	const redactedCurl = httpRequestToCurl(
		'POST',
		'https://example.test/api',
		headers,
		body,
		{ redactSensitive: true },
	);

	assert(plainCurl.includes('Bearer llm-secret'), 'ordinary curl should keep the original Authorization');
	assert(plainCurl.includes('business-token'), 'ordinary curl should keep the original token');
	assert(plainCurl.includes('body-secret'), 'ordinary curl should keep the original body');
	assert(redactedCurl.includes('Bearer [REDACTED]'), 'redacted curl should preserve the auth scheme');
	assert(!redactedCurl.includes('llm-secret'), 'redacted curl should hide the API key');
	assert(!redactedCurl.includes('business-token'), 'redacted curl should hide the token');
	assert(!redactedCurl.includes('body-secret'), 'redacted curl should hide sensitive body fields');

	const plainReport = buildHttpRequestReport({
		group: 'request.report',
		casename: 'ordinary',
		method: 'POST',
		url: 'https://example.test/api',
		headers,
		data: body,
		res: { status: 200, body: 'ok' },
		start: 1,
		stop: 2,
	});
	const redactedReport = buildHttpRequestReport({
		group: 'request.report',
		casename: 'llm',
		method: 'POST',
		url: 'https://example.test/api',
		headers,
		data: body,
		res: { status: 200, body: 'ok' },
		start: 1,
		stop: 2,
		redactSensitive: true,
	});

	assert(plainReport.description.includes('Bearer llm-secret'), 'ordinary report should not redact by default');
	assert(redactedReport.description.includes('Bearer [REDACTED]'), 'LLM-style report should redact');
	console.log('request report redaction smoke passed');
}
