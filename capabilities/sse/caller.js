import { requestSse } from './client.js';
import { buildSseAssertions } from './assertions.js';
import { consoleLog } from '../../tool/allTool.js';

/**
 * @module capabilities/sse/caller
 *
 * SSE 高层业务调用入口。底层连接和事件消费由 client.js 负责，本模块根据业务
 * 参数决定是否生成断言和写入 Allure。
 */

/**
 * 调用通用 SSE 能力，并由业务参数决定是否生成断言和打印 Allure。
 *
 * @param {Object} params requestSse() 参数及 extraAssertions
 * @returns {Object} requestSse() 结果
 */
export function callSse(params = {}) {
	const result = requestSse(params);
	if (!params.isNotLog && result.report) {
		result.report.steps = buildSseAssertions({
			result,
			requireTerminal: params.requireTerminal === true,
			requireNonEmptyBody: params.requireNonEmptyBody === true,
			extraAssertions: params.extraAssertions || [],
		});
		consoleLog(result.report);
	}
	return result;
}
