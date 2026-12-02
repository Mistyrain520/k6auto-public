import { browser } from 'k6/browser';

function serializeStorageValue(value) {
	if (value === undefined || value === null) {
		return '';
	}
	return typeof value === 'string' ? value : JSON.stringify(value);
}

export function normalizeLocalStorageEntries(storageData) {
	let source = storageData;
	if (typeof source === 'string') {
		try {
			source = JSON.parse(source);
		} catch (error) {
			throw new Error(`local storage data is not valid JSON: ${error.message}`);
		}
	}

	const entries = [];
	if (Array.isArray(source)) {
		for (const item of source) {
			const key = item && (item.key === undefined ? item.name : item.key);
			if (key === undefined || key === null || key === '') {
				throw new Error('local storage array entries must contain key or name');
			}
			entries.push([String(key), serializeStorageValue(item.value)]);
		}
	} else if (source && typeof source === 'object') {
		for (const key of Object.keys(source)) {
			entries.push([key, serializeStorageValue(source[key])]);
		}
	} else {
		throw new Error('local storage data must be an object map or an array of { key, value } entries');
	}

	if (entries.length === 0) {
		throw new Error('local storage data is empty');
	}
	return entries;
}

export async function openPageWithLocalStorage(options = {}, context = null, page = null) {
	const targetUrl = options.targetUrl;
	if (!targetUrl) {
		throw new Error('openPageWithLocalStorage: targetUrl is required');
	}

	const storageEntries = normalizeLocalStorageEntries(options.localStorageData);
	const activeContext = context || await browser.newContext({
		ignoreHTTPSErrors: options.ignoreHTTPSErrors !== false,
	});
	const activePage = page || await activeContext.newPage();
	const ownsContext = context === null || context === undefined;
	const ownsPage = page === null || page === undefined;
	const originMatch = String(targetUrl).match(/^https?:\/\/[^/]+/i);
	if (!originMatch && !options.seedUrl) {
		throw new Error('openPageWithLocalStorage: seedUrl is required for a non-HTTP target');
	}
	const seedUrl = options.seedUrl || `${originMatch[0]}/flutter_bootstrap.js`;

	try {
		if (options.onPageCreated) {
			await options.onPageCreated(activePage);
		}
		await activePage.goto(seedUrl, {
			waitUntil: 'domcontentloaded',
			timeout: options.timeout || 60000,
		});
		await activePage.evaluate(({ entries, clearExisting }) => {
			if (location.protocol !== 'http:' && location.protocol !== 'https:') {
				return;
			}
			if (clearExisting) {
				localStorage.clear();
			}
			for (const [key, value] of entries) {
				localStorage.setItem(key, value);
			}
		}, {
			entries: storageEntries,
			clearExisting: options.clearExisting !== false,
		});

		await activePage.goto(targetUrl, {
			waitUntil: options.waitUntil || 'domcontentloaded',
			timeout: options.timeout || 60000,
		});
	} catch (error) {
		if (ownsPage) {
			await activePage.close().catch(() => {});
		}
		if (ownsContext) {
			await activeContext.close().catch(() => {});
		}
		throw error;
	}

	return {
		context: activeContext,
		page: activePage,
		ownsContext,
		ownsPage,
		storageEntries,
	};
}

function findHeaderValue(headers, name) {
	const key = Object.keys(headers || {})
		.find(headerName => headerName.toLowerCase() === String(name).toLowerCase());
	return key ? headers[key] : undefined;
}

export function captureRequestAuth(page, options = {}) {
	if (!page) {
		throw new Error('captureRequestAuth: page is required');
	}
	const headerNames = {
		appId: options.appIdHeader || 'appId',
		deviceNumber: options.deviceNumberHeader || 'deviceNumber',
		token: options.tokenHeader || 'token',
	};
	const records = [];
	page.on('request', request => {
		const headers = request.headers();
		const values = {
			appId: findHeaderValue(headers, headerNames.appId),
			deviceNumber: findHeaderValue(headers, headerNames.deviceNumber),
			token: findHeaderValue(headers, headerNames.token),
		};
		if (values.appId && values.deviceNumber && values.token) {
			records.push({
				url: request.url(),
				method: request.method(),
				values,
			});
		}
	});

	return {
		getLatest() {
			return records.length > 0 ? records[records.length - 1] : null;
		},
		count() {
			return records.length;
		},
	};
}

export async function waitForRequestAuth(page, collector, options = {}) {
	const timeout = Number(options.timeout || 30000);
	const interval = Number(options.interval || 500);
	const startedAt = Date.now();

	while (Date.now() - startedAt <= timeout) {
		const record = collector.getLatest();
		if (record) {
			return {
				...record.values,
				sourceUrl: record.url,
				method: record.method,
			};
		}
		await page.waitForTimeout(interval);
	}
	throw new Error('no mobile request with appId, deviceNumber and token was captured');
}

export async function readLocalStorage(page) {
	if (!page) {
		throw new Error('readLocalStorage: page is required');
	}
	return page.evaluate(() => {
		const result = {};
		for (let index = 0; index < localStorage.length; index += 1) {
			const key = localStorage.key(index);
			if (key !== null) {
				result[key] = localStorage.getItem(key);
			}
		}
		return result;
	});
}

function findStorageValue(storage, selector) {
	const selectors = Array.isArray(selector) ? selector : [selector];
	for (const key of selectors) {
		if (key !== undefined && key !== null && storage[key] !== undefined && storage[key] !== '') {
			return storage[key];
		}
	}
	return undefined;
}

export async function waitForLocalStorageAuth(page, options = {}) {
	const selectors = {
		appId: options.appIdKey || 'appId',
		deviceNumber: options.deviceNumberKey || 'deviceNumber',
		token: options.tokenKey || 'token',
	};
	const timeout = Number(options.timeout || 30000);
	const interval = Number(options.interval || 1000);
	const startedAt = Date.now();
	let storage = {};

	while (Date.now() - startedAt <= timeout) {
		storage = await readLocalStorage(page);
		const values = {
			appId: findStorageValue(storage, selectors.appId),
			deviceNumber: findStorageValue(storage, selectors.deviceNumber),
			token: findStorageValue(storage, selectors.token),
		};
		if (values.appId && values.deviceNumber && values.token) {
			return { storage, values };
		}
		await page.waitForTimeout(interval);
	}

	const missing = Object.keys(selectors).filter(field => !findStorageValue(storage, selectors[field]));
	throw new Error(
		`local storage auth is incomplete; missing=${missing.join(',')}; `
		+ `availableKeys=${Object.keys(storage).join(',')}`,
	);
}
