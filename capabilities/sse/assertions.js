import Assertions from '../../tool/assertion.js';

/**
 * @module capabilities/sse/assertions
 *
 * SSE 领域断言构建器。
 *
 * 该模块只生成 Allure steps，不写日志。业务层根据 params.isNotLog 决定是否
 * 调用 buildSseAssertions() 和 consoleLog()。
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
 * @param {Object|Array|Function} extraAssertions 额外断言
 * @param {Object} context 断言上下文
 * @returns {Array}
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
				name: '执行SSE自定义断言',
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
 * 生成 SSE 调用断言步骤。
 *
 * @param {Object} options 断言参数
 * @param {Object} options.result requestSse() 返回结果
 * @param {boolean} [options.requireTerminal=false] 是否要求收到终止事件
 * @param {boolean} [options.requireNonEmptyBody=false] 是否要求聚合正文非空
 * @param {Object|Array|Function} [options.extraAssertions] 业务额外断言
 * @returns {Array} Allure steps
 */
export function buildSseAssertions({
	result,
	requireTerminal = false,
	requireNonEmptyBody = false,
	extraAssertions = [],
}) {
	const current = result || {};
	const res = current.res || {};
	const meta = current.meta || {};
	const context = {
		res,
		result: current,
		events: current.events || [],
		meta,
		error: current.error || '',
	};
	const defaults = [
		Assertions.isTrue(res.status === 200, 'SSE HTTP状态为200', res.status || 0),
		Assertions.isTrue(!current.error, 'SSE流无错误', current.error || '无错误'),
		Assertions.gte(meta.eventCount || 0, 1),
		Assertions.isTrue(
			requireTerminal !== true || meta.completed === true,
			'SSE收到终止事件',
			requireTerminal !== true
				? '未要求终止事件'
				: (meta.completed ? '已收到' : (meta.terminalReason || 'none')),
		),
	];

	if (requireNonEmptyBody === true) {
		const bodyLength = typeof res.body === 'string' ? res.body.length : 0;
		defaults.push(Assertions.isTrue(
			bodyLength > 0,
			'SSE聚合正文非空',
			`字符数: ${bodyLength}`,
		));
	}

	return [
		...defaults,
		...resolveExtraAssertions(extraAssertions, context),
	];
}
