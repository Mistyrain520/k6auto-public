import { createLlmError } from './errors.js';

/**
 * @module capabilities/llm/budget
 *
 * 单次 episode 的大模型调用预算。
 *
 * 预算在真实 HTTP 尝试前消耗，因此重试也会计入调用次数和输入字符数。
 * 这能防止循环、重试或错误编排导致不可控的 token 费用。
 */
export class LlmBudget {
	/**
	 * 创建一个 episode 级预算计数器。
	 *
	 * 上限为 0 表示不限制对应维度。输入字符数使用客户端估算值，用于控制
	 * 成本增长趋势，不作为服务端计费 token 的精确替代。
	 *
	 * @param {Object} [limits] 预算配置
	 * @param {number} [limits.maxCallsPerEpisode=0] 最大真实请求次数
	 * @param {number} [limits.maxInputChars=0] 最大累计输入字符数
	 */
	constructor(limits = {}) {
		this.maxCalls = Number(limits.maxCallsPerEpisode || 0);
		this.maxInputChars = Number(limits.maxInputChars || 0);
		this.calls = 0;
		this.inputChars = 0;
	}

	/**
	 * 在发起一次模型请求前扣减预算。
	 * 任一上限超出时抛出 budget_exceeded，不发送 HTTP 请求。
	 *
	 * @param {number} [inputChars=0] 本次请求的输入字符数
	 * @returns {Object} 扣减后的预算快照
	 * @throws {LlmError} 调用次数或输入字符数超过上限
	 */
	consume(inputChars = 0) {
		if (this.maxCalls > 0 && this.calls + 1 > this.maxCalls) {
			throw createLlmError(
				'budget_exceeded',
				`LLM call budget exceeded: ${this.calls}/${this.maxCalls}`,
			);
		}

		if (this.maxInputChars > 0 && this.inputChars + inputChars > this.maxInputChars) {
			throw createLlmError(
				'budget_exceeded',
				`LLM input character budget exceeded: ${this.inputChars + inputChars}/${this.maxInputChars}`,
			);
		}

		this.calls += 1;
		this.inputChars += inputChars;
		return this.snapshot();
	}

	/**
	 * 返回当前预算使用情况。
	 *
	 * @returns {{calls: number, inputChars: number, maxCalls: number, maxInputChars: number}}
	 */
	snapshot() {
		return {
			calls: this.calls,
			inputChars: this.inputChars,
			maxCalls: this.maxCalls,
			maxInputChars: this.maxInputChars,
		};
	}
}

/**
 * 创建 LlmBudget 的便捷工厂。
 *
 * @param {Object} [limits] 与 LlmBudget 构造函数相同的预算配置
 * @returns {LlmBudget}
 */
export function createLlmBudget(limits = {}) {
	return new LlmBudget(limits);
}
