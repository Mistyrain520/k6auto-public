import { llmOptions } from '../../config/apiOptions.js';
import { callLlm } from './caller.js';
import { createLlmError } from './errors.js';

/**
 * @module capabilities/llm/agent
 *
 * 通用 LLM 角色定义与调用入口。
 *
 * 角色只描述名称、系统提示词、模型 Profile 和业务元数据，不持有对话历史，
 * 也不直接发送 HTTP 请求。对话状态由场景层管理，实际请求仍由 caller/client
 * 负责，从而保持日志、断言、重试和预算行为一致。
 */

function configError(message) {
	return createLlmError('config_error', message, { retryable: false });
}

function requiredText(value, name) {
	if (typeof value !== 'string' || !value.trim()) {
		throw configError(`LLM agent ${name} is required`);
	}
	return value.trim();
}

function normalizeMetadata(metadata) {
	if (metadata === undefined || metadata === null) {
		return {};
	}
	if (typeof metadata !== 'object' || Array.isArray(metadata)) {
		throw configError('LLM agent metadata must be an object');
	}
	return { ...metadata };
}

function normalizeAgent(agent) {
	if (!agent || typeof agent !== 'object' || Array.isArray(agent)) {
		throw configError('LLM agent definition is required');
	}
	return createLlmAgent(agent);
}

function withAgentAssertion(extraAssertions, agent) {
	const agentStep = {
		name: 'LLM角色配置',
		status: 'passed',
		parameters: [
			{ name: '角色名称', value: agent.name },
			{ name: 'LLM Profile', value: agent.llmProfile },
		],
	};
	if (extraAssertions === undefined || extraAssertions === null) {
		return [agentStep];
	}
	return Array.isArray(extraAssertions)
		? [agentStep, ...extraAssertions]
		: [agentStep, extraAssertions];
}

/**
 * 创建可序列化的 LLM 角色描述。
 *
 * @param {Object} params 角色参数
 * @param {string} params.name 角色名称
 * @param {string} params.systemPrompt 完整系统提示词
 * @param {string} params.llmProfile llmOptions.profiles 中的 Profile 名
 * @param {Object} [params.metadata] 业务元数据
 * @returns {{schemaVersion: string, name: string, systemPrompt: string, llmProfile: string, metadata: Object}}
 */
export function createLlmAgent(params = {}) {
	return {
		schemaVersion: '1.0',
		name: requiredText(params.name, 'name'),
		systemPrompt: requiredText(params.systemPrompt, 'systemPrompt'),
		llmProfile: requiredText(params.llmProfile, 'llmProfile'),
		metadata: normalizeMetadata(params.metadata),
	};
}

/**
 * 校验角色定义和 Profile 引用。
 *
 * 该函数不读取 API Key、不发送模型请求，可在小说 start 等有副作用的步骤前
 * 调用，避免角色配置错误时先创建房间。
 *
 * @param {Object} agent LLM 角色描述
 * @param {Object} [settings=llmOptions] 当前生效的模型配置
 * @returns {{agent: Object, profile: Object}}
 * @throws {LlmError} 角色字段或 Profile 配置不合法
 */
export function validateLlmAgent(agent, settings = llmOptions) {
	const normalized = normalizeAgent(agent);
	if (!settings || settings.enabled === false) {
		throw configError('LLM capability is disabled');
	}
	const profile = settings.profiles && settings.profiles[normalized.llmProfile];
	if (!profile) {
		throw configError(`Unknown LLM profile: ${normalized.llmProfile}`);
	}
	if (!profile.model) {
		throw configError(`LLM profile ${normalized.llmProfile} is missing model`);
	}
	return {
		agent: normalized,
		profile,
	};
}

/**
 * 返回适合写入 episode 的角色快照。
 *
 * @param {Object} agent LLM 角色描述
 * @returns {Object} 不包含运行时状态的角色描述副本
 */
export function describeLlmAgent(agent) {
	const normalized = normalizeAgent(agent);
	return {
		...normalized,
		metadata: { ...normalized.metadata },
	};
}

/**
 * 使用角色绑定的 Profile 调用模型，并自动注入唯一 system message。
 *
 * @param {Object} agent LLM 角色描述
 * @param {Object} params callLlm 参数
 * @param {Array<{role: string, content: string}>} [params.messages] 不含 system 的对话消息
 * @returns {Object} callLlm 结果及带角色上下文的 metadata
 * @throws {LlmError} 角色、消息或模型调用不合法
 */
export function callLlmAgent(agent, params = {}) {
	const { agent: normalized } = validateLlmAgent(agent, params.settings || llmOptions);
	const sourceMessages = params.messages === undefined ? [] : params.messages;
	if (!Array.isArray(sourceMessages)) {
		throw configError('LLM agent messages must be an array');
	}
	const hasSystemMessage = sourceMessages.some(message => (
		message
		&& String(message.role || '').toLowerCase() === 'system'
	));
	if (hasSystemMessage) {
		throw configError('LLM agent messages must not contain a system role');
	}

	return callLlm({
		...params,
		profile: normalized.llmProfile,
		messages: [
			{ role: 'system', content: normalized.systemPrompt },
			...sourceMessages,
		],
		extraAssertions: withAgentAssertion(params.extraAssertions, normalized),
		metadata: {
			...(params.metadata || {}),
			agent: {
				name: normalized.name,
				llmProfile: normalized.llmProfile,
				metadata: { ...normalized.metadata },
			},
		},
	});
}
