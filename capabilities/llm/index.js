/**
 * @module capabilities/llm
 *
 * 大模型能力的聚合出口。业务代码优先从这里导入模型调用、预算、错误类型和
 * JSON 工具，避免直接依赖内部文件结构。
 */

// 模型调用入口。
export { chat, chatJson } from './client.js';
export { callLlm, callLlmJson } from './caller.js';
export { buildLlmAssertions } from './assertions.js';

// 无状态 LLM 角色定义、校验和调用入口。
export {
	createLlmAgent,
	validateLlmAgent,
	describeLlmAgent,
	callLlmAgent,
} from './agent.js';

// episode 级调用次数和输入规模预算。
export { createLlmBudget, LlmBudget } from './budget.js';

// 稳定错误类型与错误归一化工具。
export { LlmError, createLlmError, normalizeLlmError } from './errors.js';

// 模型 JSON 正文解析和轻量字段结构校验。
export { parseJsonContent, validateJsonShape } from './json.js';
