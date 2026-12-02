import { sleep } from 'k6';
import { llmOptions } from '../../config/apiOptions.js';
import { request } from '../../k6http/k6http.js';
import { createLlmError, isRetryableStatus, normalizeLlmError } from './errors.js';
import { parseJsonContent, validateJsonShape } from './json.js';

/**
 * @module capabilities/llm/client
 *
 * 通用 OpenAI-compatible Chat Completions 客户端。
 *
 * 职责：
 * - 校验模型配置和 Profile；
 * - 从 k6 的 __ENV 读取 API Key；
 * - 通过 k6http 发起非流式 HTTP 请求并返回统一 Allure 报告；
 * - 执行有限重试、预算检查、响应归一化和错误分类。
 *
 * 不负责业务 Prompt 组装、业务断言或 Allure 日志写入。
 * 配置统一来自 config/apiOptions.js 导出的 llmOptions。
 */

/**
 * 从 k6 运行时环境读取模型 API Key。
 *
 * 配置文件只保存 apiKeyEnv 变量名，避免把密钥提交到仓库。k6 会把启动进程时
 * 的系统环境变量暴露到 __ENV；未注入对应变量时立即失败，不发送请求。
 *
 * @param {Object} settings 当前生效的大模型配置
 * @returns {string} API Key
 * @throws {LlmError} 未配置 Key 时抛出 config_error
 */
function getRuntimeApiKey(settings) {
	// 配置文件只保存变量名，真实 Key 由操作系统环境变量注入 k6 的 __ENV。
	const envName = settings.apiKeyEnv || 'LLM_API_KEY';
	const apiKey = typeof __ENV !== 'undefined' ? __ENV[envName] : undefined;
	if (!apiKey) {
		throw createLlmError(
			'config_error',
			`Missing LLM API key environment variable: ${envName}`,
			{ retryable: false },
		);
	}
	return apiKey;
}

/**
 * 按名称查找模型 Profile。
 *
 * Profile 让用户模拟器、摘要器等角色共用同一连接配置，同时各自使用不同的
 * 模型、温度、输出上限和超时时间。
 *
 * @param {Object} settings 当前生效的大模型配置
 * @param {string} profileName Profile 名称
 * @returns {Object} 找到的 Profile
 * @throws {LlmError} Profile 不存在或缺少 model 时抛出 config_error
 */
function resolveProfile(settings, profileName) {
	// userSimulator 和 summarizer 使用不同模型参数，但共用同一套连接配置。
	const profiles = settings.profiles || {};
	const profile = profiles[profileName];
	if (!profile) {
		throw createLlmError(
			'config_error',
			`Unknown LLM profile: ${profileName}`,
			{ retryable: false },
		);
	}
	if (!profile.model) {
		throw createLlmError(
			'config_error',
			`LLM profile ${profileName} is missing model`,
			{ retryable: false },
		);
	}
	return profile;
}

/**
 * 估算一次请求的输入规模。
 *
 * JSON.stringify 会连同 role、分隔符等结构字符一起计数。该值主要用于本地
 * 预算保护，不等同于服务端 token 计数，也不需要引入额外 tokenizer。
 *
 * @param {Array<{role: string, content: string}>} messages Chat 消息列表
 * @returns {number} 消息序列化后的字符数
 */
function countMessageChars(messages) {
	// 本地预算使用字符数而不是精确 token 数，避免在 k6 中引入 tokenizer 依赖。
	return JSON.stringify(messages || []).length;
}

/**
 * 将服务端 usage 统一为客户端固定字段。
 *
 * 优先读取 input/output_tokens，并兼容 OpenAI 风格的
 * prompt/completion_tokens。缺少 total_tokens 时由输入和输出相加得到。
 *
 * @param {Object} usage 服务端返回的 usage 对象
 * @returns {{inputTokens: number, outputTokens: number, totalTokens: number}}
 */
function normalizeUsage(usage = {}) {
	// 同时兼容 OpenAI 的 prompt/completion_tokens 和部分网关的 input/output_tokens。
	const inputTokens = usage.input_tokens === undefined
		? (usage.prompt_tokens || 0)
		: usage.input_tokens;
	const outputTokens = usage.output_tokens === undefined
		? (usage.completion_tokens || 0)
		: usage.output_tokens;
	return {
		inputTokens,
		outputTokens,
		totalTokens: usage.total_tokens || inputTokens + outputTokens,
	};
}

/**
 * 从标准 Chat Completions 响应中提取文本内容。
 *
 * 除 choices[0].message.content 字符串外，还兼容部分网关返回的文本片段数组。
 * 空内容由 parseCompletionResponse() 统一视为非法响应。
 *
 * @param {Object} responseBody 已解析的响应体
 * @returns {string} 拼接后的模型文本
 */
function extractMessageContent(responseBody) {
	// 当前按 OpenAI-compatible 标准结构解析：choices[0].message.content。
	// 同时兼容 content 为字符串或文本片段数组的常见网关实现。
	const choice = responseBody.choices && responseBody.choices[0];
	const content = choice && choice.message ? choice.message.content : undefined;
	if (typeof content === 'string') {
		return content;
	}
	if (Array.isArray(content)) {
		return content.map(item => {
			if (typeof item === 'string') {
				return item;
			}
			return item && (item.text || item.content) ? (item.text || item.content) : '';
		}).join('');
	}
	return '';
}

/**
 * 从失败响应中提取适合日志展示的错误摘要。
 *
 * 优先使用服务端标准 error.message/code/type，其次兼容 message/code。
 * 返回内容最多保留 500 个字符，避免第三方错误页或 HTML 污染调用日志。
 *
 * @param {Object} res k6 HTTP 响应对象
 * @returns {string} 截断后的错误信息
 */
function extractErrorBody(res) {
	// 错误信息只保留前 500 个字符，避免第三方异常页或超长响应污染日志。
	try {
		const body = res.json();
		const message = body && body.error
			? (body.error.message || body.error.code || body.error.type)
			: (body && (body.message || body.code));
		return message ? String(message).slice(0, 500) : '';
	} catch (error) {
		return String(res.body || '').slice(0, 500);
	}
}

/**
 * 根据配置构造 OpenAI-compatible 结构化输出参数。
 *
 * prompt_only 模式返回 undefined，让 Prompt 自身约束 JSON 格式，避免向不支持
 * response_format 的模型或网关发送参数。json_schema 模式仅在提供 schema 时启用。
 *
 * @param {string} mode 结构化输出模式
 * @param {Object} [options] schema 配置
 * @param {Object} [options.jsonSchema] JSON Schema 定义
 * @param {string} [options.schemaName] schema 名称
 * @returns {Object|undefined} response_format 参数
 */
function buildResponseFormat(mode, options = {}) {
	// prompt_only 不发送 response_format，兼容不支持结构化输出参数的模型网关。
	if (mode === 'json_object') {
		return { type: 'json_object' };
	}
	if (mode === 'json_schema' && options.jsonSchema) {
		return {
			type: 'json_schema',
			json_schema: {
				name: options.schemaName || 'response',
				strict: true,
				schema: options.jsonSchema,
			},
		};
	}
	return undefined;
}

/**
 * 通过项目统一 HTTP 入口发起一次模型请求。
 *
 * 该函数只负责把 LLM 请求参数适配成 k6http.request() 的入参，不再自行发送
 * http.request。这样实际的 curl 日志、敏感 Header 脱敏和 Allure 报告结构都与
 * 普通业务接口保持一致。
 *
 * @param {Object} options 单次请求参数
 * @param {string} options.baseUrl 模型服务基础地址
 * @param {string} options.path Chat Completions 接口路径
 * @param {string} options.requestBody 已序列化的 JSON 请求体
 * @param {Object} options.headers 请求头
 * @param {string|number} options.timeout k6 请求超时时间
 * @param {string} options.group Allure 分组
 * @param {string} options.casename Allure 用例名
 * @param {boolean} [options.isNotLog=false] 是否跳过报告生成
 * @returns {{res: Object, report: Object|null}} k6http 原始响应和报告
 */
function requestOnce({
	baseUrl,
	path,
	requestBody,
	headers,
	timeout,
	group,
	casename,
	isNotLog = false,
}) {
	const option = {
		// k6http 负责 domainName + path 拼接，这里保持与普通接口相同的请求入口。
		domainName: String(baseUrl || '').replace(/\/+$/, ''),
		group,
		casename,
		isNotLog,
		// LLM 请求头包含 API Key，curl 报告必须显式启用脱敏。
		redactSensitive: true,
	};
	const normalizedPath = String(path || '').startsWith('/') ? path : `/${path}`;
	return request(
		option,
		'POST',
		normalizedPath,
		requestBody,
		{ headers, timeout },
	);
}

/**
 * 校验并归一化一次模型调用的日志上下文。
 *
 * @param {Object} options chat() 入参
 * @returns {{group: string, casename: string, isNotLog: boolean}}
 * @throws {LlmError} group 或 casename 缺失时抛出 config_error
 */
function resolveLogContext(options) {
	const isNotLog = options.isNotLog === true;
	const group = typeof options.group === 'string' ? options.group.trim() : '';
	const casename = typeof options.casename === 'string' ? options.casename.trim() : '';
	if (isNotLog) {
		return {
			group,
			casename,
			isNotLog,
		};
	}
	if (!group) {
		throw createLlmError('config_error', 'LLM log group is required', { retryable: false });
	}
	if (!casename) {
		throw createLlmError('config_error', 'LLM log casename is required', { retryable: false });
	}
	return {
		group,
		casename,
		isNotLog,
	};
}

/**
 * 将每次真实请求的上下文附加到最终错误。
 *
 * 业务层需要据此为每次重试生成断言并打印独立 Allure 报告。
 *
 * @param {LlmError} error 最终错误
 * @param {Array<Object>} attempts attempt 记录
 * @returns {LlmError} 带 attempts/reports 的错误
 */
function attachAttemptsToError(error, attempts) {
	error.attempts = attempts;
	error.reports = attempts.map(item => item.report).filter(Boolean);
	return error;
}

/**
 * 解析并校验模型响应，生成统一调用结果。
 *
 * @param {Object} res k6http 返回的响应
 * @param {Object} profile 当前模型 Profile
 * @param {number} latencyMs 本次真实请求耗时
 * @returns {Object} 归一化后的模型结果
 * @throws {LlmError} HTTP、JSON、截断或正文缺失错误
 */
function parseCompletionResponse(res, profile, latencyMs) {
	const requestId = res.headers && (res.headers['x-request-id'] || res.headers['X-Request-Id']);
	if (res.status < 200 || res.status >= 300) {
		const detail = extractErrorBody(res);
		throw createLlmError(
			'http_error',
			`LLM HTTP ${res.status}${detail ? `: ${detail}` : ''}`,
			{
				status: res.status,
				retryable: isRetryableStatus(res.status),
				requestId,
				latencyMs,
			},
		);
	}

	let body;
	try {
		// 正常模型响应也必须是 JSON；解析失败不重试，避免重复产生费用。
		body = res.json();
	} catch (error) {
		throw createLlmError(
			'invalid_response',
			'LLM response body is not valid JSON',
			{ status: res.status, retryable: false, requestId, latencyMs },
		);
	}

	// ⚠️ 当前按 OpenAI-compatible 标准结构实现，DeepSeek 实测可用。
	// 若切换其他模型网关，应先用真实返回校验 choices/message/content 和 usage 字段。
	const content = extractMessageContent(body);
	const choice = body.choices && body.choices[0];
	const finishReason = choice ? (choice.finish_reason || '') : '';
	const usage = normalizeUsage(body.usage || {});
	if (finishReason === 'length') {
		throw createLlmError(
			'truncated',
			'LLM response was truncated by the token limit',
			{ status: res.status, retryable: false, requestId, latencyMs },
		);
	}
	if (!content) {
		throw createLlmError(
			'invalid_response',
			'LLM response does not contain message content',
			{ status: res.status, retryable: false, requestId, latencyMs },
		);
	}

	return {
		ok: true,
		content,
		model: body.model || profile.model,
		finishReason,
		usage,
		latencyMs,
		requestId: requestId || '',
	};
}

/**
 * 调用大模型并返回普通文本结果。
 *
 * 调用过程包括参数校验、Profile 解析、Key 读取、URL 拼接、预算扣减、
 * 单次请求和有限重试。只有网络错误、408、429 和 5xx 会重试；配置错误、
 * 鉴权失败、非法响应、截断和超限均立即返回失败。
 *
 * @param {Object} options
 * @param {string} [options.profile='userSimulator'] llmOptions.profiles 中的 Profile 名
 * @param {Array<{role: string, content: string}>} options.messages Chat 消息列表
 * @param {Object} [options.settings] 覆盖默认 llmOptions，主要用于测试或其他环境
 * @param {Object} [options.budget] LlmBudget 实例，按真实请求次数累计预算
 * @param {string} [options.path] 覆盖配置中的请求路径
 * @param {string} [options.group] Allure 日志分组；isNotLog=false 时必填
 * @param {string} [options.casename] Allure 用例名；isNotLog=false 时必填
 * @param {boolean} [options.isNotLog=false] 是否跳过 Allure 报告
 * @param {Object} [options.metadata] 原样带回的业务元数据
 * @returns {Object} 模型结果、原始 res、report、reports 和 attempts
 * @throws {LlmError} 配置、网络、HTTP、响应解析或预算错误
 */
export function chat(options = {}) {
	const settings = options.settings || llmOptions;
	if (!settings || settings.enabled === false) {
		throw createLlmError('config_error', 'LLM capability is disabled', { retryable: false });
	}
	if (!settings.baseUrl) {
		throw createLlmError('config_error', 'LLM baseUrl is not configured', { retryable: false });
	}
	if (!Array.isArray(options.messages) || options.messages.length === 0) {
		throw createLlmError('config_error', 'LLM messages are required', { retryable: false });
	}

	const logContext = resolveLogContext(options);
	const profileName = options.profile || 'userSimulator';
	const profile = resolveProfile(settings, profileName);
	const apiKey = getRuntimeApiKey(settings);
	const inputChars = countMessageChars(options.messages);
	const maxRetries = settings.request ? settings.request.maxRetries : 1;
	const retryDelayMs = settings.request ? settings.request.retryDelayMs : 1000;
	const attempts = [];
	let lastError;

	// 重试只发生在可恢复错误上；每次尝试都消耗一次预算，因为每次都会真实计费。
	for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
		if (options.budget) {
			options.budget.consume(inputChars);
		}
		// 当前能力只支持非流式文本调用；流式互动小说由独立 SSE 能力处理。
		// 请求体中未声明 tools/web_search，模型只能依据 messages 中已有上下文回答，
		// 不会自动访问互联网。需要实时信息时，应由外部能力取数后再写入 messages。
		const payload = {
			model: profile.model,
			messages: options.messages,
			stream: false,
			temperature: profile.temperature,
			max_tokens: profile.maxOutputTokens,
		};
		const responseFormat = buildResponseFormat(
			options.structuredOutputMode || settings.structuredOutputMode,
			{
				jsonSchema: options.jsonSchema,
				schemaName: options.schemaName,
			},
		);
		if (responseFormat) {
			payload.response_format = responseFormat;
		}

		const attemptCasename = attempt === 0
			? logContext.casename
			: `${logContext.casename} (attempt ${attempt + 1})`;
		const attemptStartedAt = Date.now();
		let response;
		try {
			response = requestOnce({
				baseUrl: settings.baseUrl,
				path: options.path || settings.path,
				requestBody: JSON.stringify(payload),
				headers: {
					// API Key 只进入真实请求头；k6http 生成报告时会统一脱敏。
					'Content-Type': 'application/json',
					'Accept': 'application/json',
					'Authorization': `Bearer ${apiKey}`,
				},
				timeout: profile.timeout || settings.timeout,
				group: logContext.group,
				casename: attemptCasename,
				isNotLog: logContext.isNotLog,
			});
		} catch (error) {
			lastError = createLlmError(
				'network_error',
				error && error.message ? error.message : 'LLM request failed',
				{ retryable: true },
			);
			attempts.push({
				attempt: attempt + 1,
				profileName,
				profile,
				res: null,
				report: null,
				result: null,
				error: lastError,
			});
			if (!lastError.retryable || attempt >= maxRetries) {
				throw attachAttemptsToError(lastError, attempts);
			}
			if (retryDelayMs > 0) {
				sleep(retryDelayMs / 1000);
			}
			continue;
		}

		const latencyMs = Date.now() - attemptStartedAt;
		let result = null;
		let attemptError = null;
		try {
			result = parseCompletionResponse(response.res, profile, latencyMs);
			const maxOutputChars = settings.limits
				? settings.limits.maxOutputCharsPerCall
				: 0;
			if (maxOutputChars > 0 && result.content.length > maxOutputChars) {
				// 输出超限属于确定性结果，不通过重试解决。
				throw createLlmError(
					'output_limit_exceeded',
					`LLM output exceeded ${maxOutputChars} characters`,
					{ retryable: false, requestId: result.requestId, latencyMs: result.latencyMs },
				);
			}
		} catch (error) {
			attemptError = normalizeLlmError(error);
		}

		attempts.push({
			attempt: attempt + 1,
			profileName,
			profile,
			res: response.res,
			report: response.report,
			result,
			error: attemptError,
		});
		if (attemptError) {
			lastError = attemptError;
			if (!lastError.retryable || attempt >= maxRetries) {
				throw attachAttemptsToError(lastError, attempts);
			}
			// 仅对 408、429、5xx 和网络错误做有限退避等待。
			if (retryDelayMs > 0) {
				sleep(retryDelayMs / 1000);
			}
			continue;
		}

		return {
			...result,
			res: response.res,
			report: response.report,
			reports: attempts.map(item => item.report).filter(Boolean),
			attempts,
			// metadata 用于把 Prompt ID、测试名等上下文带回给调用方，不发送给模型。
			metadata: options.metadata || {},
		};
	}

	throw attachAttemptsToError(lastError, attempts);
}

/**
 * 调用大模型并要求返回 JSON。
 *
 * 默认强制使用 response_format=json_object；普通文本调用仍走 chat() 的
 * structuredOutputMode 配置，避免角色对话等文本输出被误改成 JSON。
 *
 * 文本解析和字段校验在客户端完成，调用方可以直接使用返回的 json 字段。
 * schemaHint 只做轻量类型校验，不是完整的 JSON Schema 实现。
 *
 * @param {Object} options 与 chat() 相同的请求参数
 * @param {string} [options.group] Allure 日志分组；isNotLog=false 时必填
 * @param {string} [options.casename] Allure 用例名；isNotLog=false 时必填
 * @param {Object} [options.schemaHint] 模型 JSON 结果的轻量类型契约
 * @returns {Object} chat() 的返回值，并额外包含解析后的 json 字段
 * @throws {LlmError} 模型调用失败或返回内容不是合法 JSON
 */
export function chatJson(options = {}) {
	const response = chat({
		...options,
		structuredOutputMode: options.structuredOutputMode || 'json_object',
	});
	let json;
	try {
		json = parseJsonContent(response.content);
		if (options.schemaHint) {
			validateJsonShape(json, options.schemaHint);
		}
	} catch (error) {
		// JSON 解析发生在传输成功后，需要把响应上下文带回业务层用于断言和日志。
		error.res = response.res;
		error.report = response.report;
		error.reports = response.reports;
		error.attempts = response.attempts;
		error.jsonError = {
			type: error.type,
			message: error.message,
		};
		throw error;
	}
	return {
		...response,
		json,
	};
}
