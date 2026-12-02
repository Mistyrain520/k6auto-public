/**
 * SSE 能力的标准错误类型。
 *
 * config_error：参数或日志上下文不合法；
 * invalid_response：无法取得有效的 SSE 响应。
 */
export class SseError extends Error {
	/**
	 * @param {string} type 稳定错误分类
	 * @param {string} message 可读错误信息
	 * @param {Object} [details] 附加诊断信息
	 * @param {boolean} [details.retryable=false] 是否允许自动重试
	 * @param {Object} [details.result] 已生成但未正常返回的 SSE 结果
	 */
	constructor(type, message, details = {}) {
		super(message);
		this.name = 'SseError';
		this.type = type;
		this.retryable = details.retryable === true;
		this.result = details.result || null;
	}
}

/**
 * 创建标准 SSE 错误。
 *
 * @param {string} type 错误分类
 * @param {string} message 错误信息
 * @param {Object} [details] 附加诊断信息
 * @returns {SseError}
 */
export function createSseError(type, message, details = {}) {
	return new SseError(type, message, details);
}
