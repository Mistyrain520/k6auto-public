import sse from 'k6/x/sse';
import { sanitizeHeadersForLog } from '../../tool/logSanitizer.js';
import { buildHttpRequestReport } from '../../tool/requestReport.js';
import { createSseError } from './errors.js';

/**
 * @module capabilities/sse/client
 *
 * 通用 POST/GET SSE 传输能力。
 *
 * 职责：
 * - 使用 k6/x/sse 建立连接并消费事件；
 * - 提供 open/event/error 生命周期和主动关闭条件；
 * - 统计事件数、首事件耗时、总耗时和终止状态；
 * - 通过 requestReport 生成与 k6http 一致的 Allure 报告。
 *
 * 不负责解释业务事件，例如互动小说正文、选项和角色状态。业务协议应由
 * apiTest 或 scenarios 层根据真实 SSE 样本处理。
 */

/**
 * 将事件转换为可记录的摘要。
 *
 * @param {Object} event k6/x/sse 事件
 * @param {boolean} captureData 是否保留完整 data
 * @returns {Object} 事件摘要
 */
function normalizeEvent(event, captureData) {
	const current = event || {};
	const data = current.data === undefined || current.data === null
		? ''
		: String(current.data);
	const record = {
		id: current.id === undefined ? '' : String(current.id),
		name: current.name === undefined ? '' : String(current.name),
		comment: current.comment === undefined ? '' : String(current.comment),
		dataLength: data.length,
	};
	if (captureData) {
		record.data = data;
	} else {
		record.dataPreview = data.slice(0, 200);
	}
	return record;
}

/**
 * 保留一条 SSE 事件的完整原文，不受 captureEvents 影响。
 *
 * @param {Object} event k6/x/sse 事件
 * @returns {Object} 完整事件副本
 */
function copyRawEvent(event) {
	const current = event || {};
	return {
		id: current.id === undefined ? '' : String(current.id),
		name: current.name === undefined ? '' : String(current.name),
		comment: current.comment === undefined ? '' : String(current.comment),
		data: current.data === undefined || current.data === null
			? ''
			: String(current.data),
	};
}

/**
 * 从事件 data 中解析 JSON 对象。
 *
 * @param {string} data SSE 原始 data
 * @returns {Object|null}
 */
function parseEventData(data) {
	try {
		const parsed = JSON.parse(String(data || ''));
		return parsed && typeof parsed === 'object' ? parsed : null;
	} catch (error) {
		return null;
	}
}

/**
 * 将事件名为 error 的服务端消息转换为可报告的应用错误。
 *
 * @param {Object} event k6/x/sse 事件
 * @returns {{event: Object, message: string, retryable: boolean}}
 */
function buildApplicationError(event) {
	const rawEvent = copyRawEvent(event);
	const parsed = parseEventData(rawEvent.data);
	return {
		event: rawEvent,
		message: parsed && parsed.message
			? String(parsed.message)
			: (rawEvent.data || 'SSE application error'),
		retryable: Boolean(parsed && parsed.retryable === true),
	};
}

/**
 * 从 SSE error 事件或异常中提取可读信息。
 *
 * @param {unknown} error 原始错误
 * @returns {string}
 */
function extractErrorMessage(error) {
	if (!error) {
		return '';
	}
	try {
		if (typeof error.error === 'function') {
			const nested = error.error();
			return nested && nested.message ? String(nested.message) : String(nested);
		}
	} catch (nestedError) {
		return String(error);
	}
	return error.message ? String(error.message) : String(error);
}

/**
 * 校验 SSE 调用必填参数。
 *
 * @param {Object} options 调用参数
 * @returns {void}
 * @throws {SseError} URL、group 或 casename 缺失
 */
function validateOptions(options) {
	if (!options.url) {
		throw createSseError('config_error', 'SSE url is required');
	}
	if (options.isNotLog === true) {
		return;
	}
	if (typeof options.group !== 'string' || !options.group.trim()) {
		throw createSseError('config_error', 'SSE log group is required');
	}
	if (typeof options.casename !== 'string' || !options.casename.trim()) {
		throw createSseError('config_error', 'SSE log casename is required');
	}
}

/**
 * 将应用层的聚合结果转换成报告 message。
 *
 * @param {unknown} reportMessage 字符串或接收上下文的方法
 * @param {Object} context 当前 SSE 上下文
 * @returns {string}
 */
function resolveReportMessage(reportMessage, context) {
	try {
		const value = typeof reportMessage === 'function'
			? reportMessage(context)
			: reportMessage;
		return value === undefined || value === null || value === ''
			? `SSE 共接收 ${context.meta.eventCount} 个事件`
			: String(value);
	} catch (error) {
		return `SSE reportMessage 执行失败: ${extractErrorMessage(error)}`;
	}
}

/**
 * 为通用报告追加 SSE 汇总信息。
 *
 * @param {Object} report requestReport 生成的基础报告
 * @param {Object} meta SSE 元数据
 * @param {Object|null} errorEvent 服务端 error 事件原文
 * @returns {Object} 追加描述后的报告
 */
function appendSseDescription(report, meta, errorEvent) {
	const summary = [
		'',
		'### SSE 汇总',
		`- 事件数：${meta.eventCount}`,
		`- 首事件耗时：${meta.firstEventLatencyMs}ms`,
		`- 总耗时：${meta.durationMs}ms`,
		`- 终止原因：${meta.terminalReason || 'none'}`,
		`- 是否完整：${meta.completed ? 'yes' : 'no'}`,
		`- 是否主动关闭：${meta.closedByPolicy ? 'yes' : 'no'}`,
	];
	if (errorEvent) {
		summary.push(
			'',
			'### SSE 错误消息',
			`- 事件名：${errorEvent.name || 'error'}`,
			'',
			errorEvent.data || '无内容',
		);
	}
	summary.push(
		'',
		'### SSE 聚合正文',
		'',
		report.message || '无内容',
	);
	return {
		...report,
		description: `${report.description}\n${summary.join('\n')}`,
	};
}

/**
 * 发起一次 SSE 请求并等待事件流结束或主动关闭。
 *
 * 返回值始终尽量提供 res/report/events/meta，便于失败时保留现场。网络错误、
 * HTTP 非 200、事件处理器异常、未收到业务终止事件都会通过 ok=false 表达。
 *
 * @param {Object} options SSE 调用参数
 * @param {string} options.url 完整 SSE URL
 * @param {string} [options.method='POST'] HTTP 方法
 * @param {Object} [options.headers] 请求头
 * @param {string|Object} [options.body] 请求体
 * @param {string|number} [options.timeout] 连接/读取超时
 * @param {string} [options.group] Allure 分组；isNotLog=false 时必填
 * @param {string} [options.casename] Allure 用例名；isNotLog=false 时必填
 * @param {boolean} [options.isNotLog=false] 是否跳过 Allure 报告
 * @param {boolean} [options.captureEvents=false] 是否在 events 中保留完整 data
 * @param {boolean} [options.logEvents=false] 是否逐条打印完整 SSE 事件
 * @param {boolean} [options.requireTerminal=false] 未主动终止时是否视为失败
 * @param {number} [options.maxEvents=0] 最大事件数，0 表示不限制
 * @param {Function} [options.stopWhen] 判断是否收到业务终止事件
 * @param {Function} [options.onEvent] 每个事件的业务处理回调
 * @param {Function|string} [options.reportMessage] 报告 message 或生成函数
 * @returns {Object} ok、res、report、events、meta、error、errorType、errorEvent、retryable
 * @throws {SseError} URL 或日志上下文参数非法
 */
export function requestSse(options = {}) {
	validateOptions(options);
	const method = String(options.method || 'POST').toUpperCase();
	const requestHeaders = {
		Accept: 'text/event-stream',
		...(options.headers || {}),
	};
	const requestBody = options.body && typeof options.body === 'object'
		? JSON.stringify(options.body)
		: options.body;
	const sseParams = {
		method,
		headers: requestHeaders,
	};
	if (requestBody !== undefined && requestBody !== null) {
		sseParams.body = requestBody;
	}
	if (options.timeout !== undefined && options.timeout !== null) {
		sseParams.timeout = options.timeout;
	}
	if (options.tags) {
		sseParams.tags = options.tags;
	}
	const captureEvents = options.captureEvents === true;
	const events = [];
	const start = Date.now();
	let openedAt = 0;
	let firstEventAt = 0;
	let eventCount = 0;
	let terminalReason = '';
	let terminalEvent = '';
	let closedByPolicy = false;
	let errorMessage = '';
	let errorEvent = null;
	let retryable = false;
	let response = null;

	const closeClient = (client, reason, event) => {
		if (closedByPolicy) {
			return;
		}
		closedByPolicy = true;
		terminalReason = reason;
		if (event) {
			terminalEvent = event.name || event.id || String(event.data || '').slice(0, 100);
		}
		try {
			client.close();
		} catch (error) {
			errorMessage = extractErrorMessage(error);
		}
	};

	try {
		response = sse.open(options.url, sseParams, client => {
			client.on('open', () => {
				openedAt = Date.now();
			});
			client.on('event', event => {
				eventCount += 1;
				if (!firstEventAt) {
					firstEventAt = Date.now();
				}
				const normalizedEvent = normalizeEvent(event, captureEvents);
				events.push(normalizedEvent);
				if (options.logEvents === true) {
					console.log(`[sse.event] ${JSON.stringify({
						index: eventCount - 1,
						id: normalizedEvent.id,
						name: normalizedEvent.name,
						data: String(event && event.data || ''),
					})}`);
				}

				if (String(event && event.name || '').trim().toLowerCase() === 'error') {
					const applicationError = buildApplicationError(event);
					errorEvent = applicationError.event;
					retryable = applicationError.retryable;
					errorMessage = applicationError.message;
					terminalReason = 'application_error';
					terminalEvent = errorEvent.name || 'error';
					try {
						client.close();
					} catch (error) {
						errorMessage = `${errorMessage}; SSE close failed: ${extractErrorMessage(error)}`;
					}
					return;
				}

				try {
					if (options.onEvent) {
						options.onEvent(event, {
							index: eventCount - 1,
							count: eventCount,
							openedAt,
							firstEventAt,
						});
					}
					if (options.stopWhen && options.stopWhen(event, {
						index: eventCount - 1,
						count: eventCount,
					})) {
						closeClient(client, 'stop_condition', event);
						return;
					}
					if (Number(options.maxEvents) > 0 && eventCount >= Number(options.maxEvents)) {
						closeClient(client, 'max_events', event);
					}
				} catch (error) {
					errorMessage = extractErrorMessage(error);
					closeClient(client, 'event_handler_error', event);
				}
			});
			client.on('error', error => {
				errorMessage = extractErrorMessage(error);
				terminalReason = terminalReason || 'stream_error';
			});
		});
	} catch (error) {
		errorMessage = extractErrorMessage(error);
		terminalReason = terminalReason || 'open_error';
	}

	const stop = Date.now();
	const status = response && response.status ? response.status : 0;
	const completed = terminalReason === 'stop_condition';
	if (!errorMessage && status !== 200) {
		errorMessage = response && response.error
			? String(response.error)
			: `SSE HTTP ${status || 'unknown'}`;
		terminalReason = terminalReason || 'http_error';
	}
	if (options.requireTerminal === true && !completed && !errorMessage) {
		errorMessage = 'SSE stream ended without terminal event';
		terminalReason = terminalReason || 'incomplete_stream';
	}

	const meta = {
		eventCount,
		openedLatencyMs: openedAt ? openedAt - start : 0,
		firstEventLatencyMs: firstEventAt ? firstEventAt - start : 0,
		durationMs: stop - start,
		terminalEvent,
		terminalReason,
		completed,
		closedByPolicy,
	};
	const normalizedResponse = {
		url: response && response.url ? response.url : options.url,
		status,
		headers: sanitizeHeadersForLog(response && response.headers ? response.headers : {}),
		body: '',
		error: errorMessage,
	};
	const context = {
		events,
		meta,
		status,
		errorEvent,
		retryable,
	};
	const reportMessage = resolveReportMessage(options.reportMessage, context);
	normalizedResponse.body = reportMessage;
	let report = null;
	if (options.isNotLog !== true) {
		report = appendSseDescription(buildHttpRequestReport({
			group: options.group,
			casename: options.casename,
			method,
			url: options.url,
			headers: requestHeaders,
			data: requestBody,
			res: normalizedResponse,
			start,
			stop,
		}), meta, errorEvent);
	}

	const result = {
		ok: status === 200 && !errorMessage,
		res: normalizedResponse,
		report,
		events,
		meta,
		error: errorMessage,
		errorEvent,
		retryable,
		errorType: errorMessage ? (
			terminalReason === 'event_handler_error'
				? 'handler_error'
				: (
					terminalReason === 'incomplete_stream'
						? 'incomplete_stream'
						: (
							terminalReason === 'http_error'
								? 'http_error'
								: (
									terminalReason === 'application_error'
										? 'application_error'
										: 'sse_error'
								)
						)
				)
		) : '',
	};

	return result;
}
