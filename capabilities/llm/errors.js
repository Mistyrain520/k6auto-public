/**
 * @module capabilities/llm/errors
 *
 * 大模型能力的标准错误类型。
 *
 * type 用于调用方稳定判断错误来源，常见值：
 * - config_error：配置或 Profile 不合法；
 * - network_error：HTTP 客户端或连接异常；
 * - http_error：模型网关返回非 2xx；
 * - invalid_response：响应缺少标准字段；
 * - invalid_json：模型正文无法解析为 JSON；
 * - truncated：模型因 token 上限截断；
 * - output_limit_exceeded：输出超过本地字符预算；
 * - budget_exceeded：调用次数或输入字符超限。
 */
export class LlmError extends Error {
	/**
	 * @param {string} type 稳定错误分类，供调用方分支处理
	 * @param {string} message 可读错误信息
	 * @param {Object} [details] 附加诊断信息
	 * @param {number} [details.status=0] HTTP 状态码
	 * @param {boolean} [details.retryable=false] 是否允许自动重试
	 * @param {string} [details.requestId=''] 模型网关请求 ID
	 * @param {number} [details.latencyMs=0] 失败请求耗时
	 */
	constructor(type, message, details = {}) {
		super(message);
		this.name = 'LlmError';
		this.type = type;
		this.status = details.status || 0;
		this.retryable = details.retryable === true;
		this.requestId = details.requestId || '';
		this.latencyMs = details.latencyMs || 0;
	}
}

/**
 * 创建标准 LlmError。
 *
 * 统一通过工厂创建，避免各模块遗漏 name、retryable 等字段，或使用不一致的
 * 错误结构。
 *
 * @param {string} type 错误分类
 * @param {string} message 错误信息
 * @param {Object} [details] 附加诊断信息
 * @returns {LlmError}
 */
export function createLlmError(type, message, details = {}) {
	return new LlmError(type, message, details);
}

/**
 * 判断 HTTP 状态是否值得重试。
 *
 * 408、429 和服务端 5xx 通常是瞬时问题；其余 4xx 多为参数、鉴权或权限问题，
 * 原样重试只会增加费用和延迟。
 *
 * @param {number} status HTTP 状态码
 * @returns {boolean}
 */
export function isRetryableStatus(status) {
	return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

/**
 * 将任意异常归一化为 LlmError。
 *
 * @param {unknown} error 原始异常
 * @returns {LlmError} 已识别错误原样返回，未知错误按可重试网络错误处理
 */
export function normalizeLlmError(error) {
	if (error instanceof LlmError) {
		return error;
	}
	return createLlmError(
		'network_error',
		error && error.message ? error.message : 'LLM request failed',
		{ retryable: true },
	);
}
