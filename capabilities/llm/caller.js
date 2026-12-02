import { chat, chatJson } from './client.js';
import { buildLlmAssertions } from './assertions.js';
import { consoleLog } from '../../tool/allTool.js';

/**
 * @module capabilities/llm/caller
 *
 * LLM 高层业务调用入口，对应 `apiTest/core/apiCaller.js` 的断言和日志编排职责。
 * 底层 HTTP、重试和响应解析仍由 client.js 完成。
 */

/**
 * 为 LLM 每次真实请求生成断言并写入 Allure。
 *
 * @param {Array<Object>} attempts capability 返回的 attempt 记录
 * @param {Object} params 业务参数
 * @param {Object|null} finalResult 最终成功结果
 * @param {Error|null} jsonError chatJson 的 JSON 解析错误
 * @returns {void}
 */
function logLlmAttempts(attempts, params, finalResult, jsonError) {
	if (params.isNotLog || !Array.isArray(attempts)) {
		return;
	}
	const lastIndex = attempts.length - 1;
	attempts.forEach((attempt, index) => {
		if (!attempt.report) {
			return;
		}
		const isFinal = index === lastIndex;
		const attemptResult = isFinal && finalResult
			? { ...attempt.result, json: finalResult.json }
			: attempt.result;
		attempt.report.steps = buildLlmAssertions({
			res: attempt.res,
			result: attemptResult,
			error: attempt.error,
			profile: attempt.profile,
			attempt: attempt.attempt,
			json: isFinal && finalResult ? finalResult.json : undefined,
			jsonError: isFinal ? jsonError : undefined,
			extraAssertions: params.extraAssertions || [],
		});
		consoleLog(attempt.report);
	});
}

/**
 * 调用普通文本模型，并由业务参数决定是否断言和打印 Allure。
 *
 * @param {Object} params chat() 参数及 extraAssertions
 * @returns {Object} chat() 结果
 */
export function callLlm(params = {}) {
	try {
		const result = chat(params);
		logLlmAttempts(result.attempts, params, null, null);
		return result;
	} catch (error) {
		logLlmAttempts(error.attempts || [], params, null, null);
		throw error;
	}
}

/**
 * 调用 JSON 模型，并把 JSON 解析/结构校验纳入最终 attempt 的断言。
 *
 * @param {Object} params chatJson() 参数及 extraAssertions
 * @returns {Object} chatJson() 结果
 */
export function callLlmJson(params = {}) {
	try {
		const result = chatJson(params);
		logLlmAttempts(result.attempts, params, result, null);
		return result;
	} catch (error) {
		const jsonError = error.jsonError || (
			error.type === 'invalid_json' ? error : null
		);
		logLlmAttempts(error.attempts || [], params, null, jsonError);
		throw error;
	}
}
