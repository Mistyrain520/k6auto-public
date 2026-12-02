const SENSITIVE_HEADERS = new Set([
	'authorization',
	'proxy-authorization',
	'x-api-key',
	'api-key',
	'cookie',
	'set-cookie',
	'x-parse-session-token',
	'token',
	'x-auth-token',
	'admin-token',
]);

const SENSITIVE_BODY_KEYS = new Set([
	'password',
	'passwd',
	'sessiontoken',
	'apikey',
	'accesstoken',
	'refreshtoken',
	'clientsecret',
]);

function redactHeaderValue(name, value) {
	const text = Array.isArray(value) ? value.join(', ') : String(value);
	const authScheme = name === 'authorization' || name === 'proxy-authorization'
		? text.trim().match(/^(\S+)\s+/)
		: null;
	return authScheme ? `${authScheme[1]} [REDACTED]` : '[REDACTED]';
}

export function sanitizeHeadersForLog(headers = {}) {
	const safeHeaders = {};
	for (const key in headers) {
		const normalizedKey = String(key).toLowerCase();
		safeHeaders[key] = SENSITIVE_HEADERS.has(normalizedKey)
			? redactHeaderValue(normalizedKey, headers[key])
			: headers[key];
	}
	return safeHeaders;
}

function sanitizeJsonValue(value) {
	if (Array.isArray(value)) {
		let changed = false;
		const next = value.map(item => {
			const result = sanitizeJsonValue(item);
			changed = changed || result.changed;
			return result.value;
		});
		return { value: next, changed };
	}

	if (value && typeof value === 'object') {
		let changed = false;
		const next = {};
		for (const key in value) {
			if (!Object.prototype.hasOwnProperty.call(value, key)) {
				continue;
			}
			if (SENSITIVE_BODY_KEYS.has(String(key).toLowerCase())) {
				next[key] = '[REDACTED]';
				changed = true;
				continue;
			}
			const result = sanitizeJsonValue(value[key]);
			next[key] = result.value;
			changed = changed || result.changed;
		}
		return { value: next, changed };
	}

	return { value, changed: false };
}

export function sanitizeBodyForLog(data) {
	if (typeof data === 'string') {
		try {
			const parsed = JSON.parse(data);
			const result = sanitizeJsonValue(parsed);
			return result.changed ? JSON.stringify(result.value) : data;
		} catch (error) {
			return data;
		}
	}

	if (data && typeof data === 'object') {
		return sanitizeJsonValue(data).value;
	}

	return data;
}
