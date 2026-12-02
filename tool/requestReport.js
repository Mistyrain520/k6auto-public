import {
	sanitizeBodyForLog,
	sanitizeHeadersForLog,
} from './logSanitizer.js';

/**
 * 将值转换为 shell 双引号字符串。
 *
 * @param {unknown} value 待转义值
 * @returns {string} 可直接用于 bash 双引号参数的内容
 */
function shellDoubleQuote(value) {
	const text = String(value)
		.replace(/\\/g, '\\\\')
		.replace(/"/g, '\\"')
		.replace(/\$/g, '\\$')
		.replace(/`/g, '\\`');
	return `"${text}"`;
}

/**
 * 将值转换为 shell 单引号字符串。
 *
 * 单引号内部不能直接出现单引号，因此使用 shell 标准的
 * `'` + `\'` + `'` 拼接方式处理，保证 Prompt 中包含单引号时 curl 仍可执行。
 *
 * @param {unknown} value 待转义值
 * @returns {string} 单引号包裹的 shell 参数
 */
function shellSingleQuote(value) {
	const text = String(value).replace(/'/g, "'\\''");
	return `'${text}'`;
}

/**
 * 将 HTTP 请求转换为可复制的 curl 命令。
 *
 * 默认按原值生成 curl。调用方显式设置 redactSensitive=true 时，Authorization、
 * Cookie、API Key 等敏感 Header 以及请求体中的敏感字段由 logSanitizer 统一脱敏。
 * 该函数只生成日志文本，不会修改传入的 headers 或 data。
 *
 * @param {string} method HTTP 方法
 * @param {string} url 完整请求 URL
 * @param {Object} [headers] 请求头
 * @param {unknown} [data] 请求体；对象会被 JSON.stringify
 * @param {Object} [options] curl 生成选项
 * @param {boolean} [options.redactSensitive=false] 是否脱敏敏感 Header 和字段
 * @returns {string} curl 命令
 */
export function httpRequestToCurl(method, url, headers = {}, data, options = {}) {
	const safeHeaders = options.redactSensitive === true
		? sanitizeHeadersForLog(headers)
		: headers;
	const safeData = options.redactSensitive === true
		? sanitizeBodyForLog(data)
		: data;
	const parts = [`curl -X ${method}`];

	for (const key in safeHeaders) {
		if (!Object.prototype.hasOwnProperty.call(safeHeaders, key)) {
			continue;
		}
		const header = `${key}: ${safeHeaders[key]}`;
		parts.push(`-H ${shellDoubleQuote(header)}`);
	}

	if (safeData) {
		const body = typeof safeData === 'string' ? safeData : JSON.stringify(safeData);
		parts.push(`-d ${shellSingleQuote(body)}`);
	}
	parts.push(shellDoubleQuote(url));
	return parts.join(' ');
}

/**
 * 生成统一的 Allure 请求描述。
 *
 * @param {string} curl 已脱敏的 curl 命令
 * @returns {string} Markdown/Bash 描述
 */
export function buildCurlDescription(curl) {
	return `如下为curl实际请求:\n\n\`\`\`bash\n${curl}\n\`\`\``;
}

/**
 * 为普通 HTTP、LLM 和后续 SSE 请求生成一致的基础报告结构。
 *
 * @param {Object} options 报告参数
 * @param {string} options.group Allure 分组
 * @param {string} [options.casename] Allure 用例名
 * @param {string} options.method HTTP 方法
 * @param {string} options.url 完整请求 URL
 * @param {Object} [options.headers] 请求头
 * @param {unknown} [options.data] 请求体
 * @param {Object} options.res k6 响应；网络失败时允许传入空对象
 * @param {number} options.start 请求开始时间戳
 * @param {number} options.stop 请求结束时间戳
 * @param {boolean} [options.redactSensitive=false] 是否脱敏 curl 中的敏感信息
 * @returns {Object} 可直接交给 consoleLog() 的报告
 */
export function buildHttpRequestReport({
	group,
	casename,
	method,
	url,
	headers,
	data,
	res,
	start,
	stop,
	redactSensitive = false,
}) {
	const response = res || {};
	const curl = httpRequestToCurl(method, url, headers, data, { redactSensitive });
	return {
		group,
		casename,
		resStatus: response.status || 0,
		start,
		stop,
		description: buildCurlDescription(curl),
		message: response.body || '无返回体,点击可查看更多信息',
		trace: response.error,
	};
}
