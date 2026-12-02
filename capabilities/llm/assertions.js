import Assertions from '../../tool/assertion.js';

/**
 * @module capabilities/llm/assertions
 *
 * LLM 领域断言构建器。
 *
 * 该模块只生成 Allure steps，不写日志，也不发送模型请求。业务层根据
 * params.isNotLog 决定是否调用 buildLlmAssertions() 和 consoleLog()。
 */

/**
 * 将单个断言或断言数组统一为数组。
 *
 * @param {Object|Array|Function|null} assertions 断言定义
 * @returns {Array}
 */
function normalizeAssertions(assertions) {
	if (!assertions) {
		return [];
	}
	return Array.isArray(assertions) ? assertions : [assertions];
}

/**
 * 执行额外断言。
 *
 * 支持直接断言对象、断言数组和接收上下文后返回断言的方法。断言方法异常会
 * 转成 broken step，避免断言自身中断业务流程。
 *
 * @param {Object|Array|Function} extraAssertions 额外断言
 * @param {Object} context 断言上下文
 * @returns {Array} 断言 steps
 */
function resolveExtraAssertions(extraAssertions, context) {
	const steps = [];
	for (const assertion of normalizeAssertions(extraAssertions)) {
		if (typeof assertion !== 'function') {
			steps.push(...normalizeAssertions(assertion));
			continue;
		}
		try {
			steps.push(...normalizeAssertions(assertion(context)));
		} catch (error) {
			steps.push({
				name: '执行LLM自定义断言',
				status: 'broken',
				parameters: [{
					name: '实际结果',
					value: error && error.message ? error.message : String(error),
				}],
			});
		}
	}
	return steps.filter(Boolean);
}

/**
 * 生成 LLM 调用断言步骤。
 *
 * @param {Object} options 断言参数
 * @param {Object} options.res 原始 k6 HTTP 响应；网络失败时可为空
 * @param {Object} [options.result] 归一化模型结果
 * @param {Error} [options.error] 调用或解析错误
 * @param {Object} [options.profile] 当前模型 Profile
 * @param {number} [options.attempt=1] 第几次真实请求
 * @param {Object} [options.json] chatJson 成功解析得到的结果
 * @param {Error} [options.jsonError] chatJson 解析或结构校验错误
 * @param {Object|Array|Function} [options.extraAssertions] 业务额外断言
 * @returns {Array} Allure steps
 */
export function buildLlmAssertions({
	res,
	result,
	error,
	profile,
	attempt = 1,
	json,
	jsonError,
	extraAssertions = [],
}) {
	const context = {
		res,
		result,
		error,
		profile,
		attempt,
		json,
		jsonError,
	};
	const defaults = [
		Assertions.assertion200(res || { status: 0 }),
		Assertions.isTrue(
			!error && Boolean(result),
			'LLM调用成功',
			error
				? `${error.type || 'error'}: ${error.message || error}`
				: (result ? '成功' : '无模型结果'),
		),
		Assertions.isNotEmpty(result && result.content, '模型回复'),
	];

	if (json !== undefined || jsonError) {
		defaults.push(Assertions.isTrue(
			!jsonError && json !== undefined,
			'模型回复JSON有效',
			jsonError
				? jsonError.message || String(jsonError)
				: (json !== undefined ? '合法' : '未解析'),
		));
	}

	return [
		...defaults,
		...resolveExtraAssertions(extraAssertions, context),
	];
}
