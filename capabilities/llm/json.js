import { createLlmError } from './errors.js';

/**
 * @module capabilities/llm/json
 *
 * 模型 JSON 文本处理工具。
 *
 * 部分 OpenAI-compatible 模型即使被要求返回 JSON，也可能使用 Markdown
 * 代码块包裹结果，因此解析前先剥离围栏。
 */

/**
 * 去掉模型偶尔附加的 Markdown JSON 代码块围栏。
 *
 * 输入不是完整围栏时原样返回，避免破坏已经合法的纯 JSON 文本。
 *
 * @param {string} content 模型原始文本
 * @returns {string} 可交给 JSON.parse 的文本
 */
function stripMarkdownFence(content) {
	const text = String(content || '').trim();
	if (!text.startsWith('```')) {
		return text;
	}

	const firstLineEnd = text.indexOf('\n');
	const lastFence = text.lastIndexOf('```');
	if (firstLineEnd < 0 || lastFence <= firstLineEnd) {
		return text;
	}
	return text.slice(firstLineEnd + 1, lastFence).trim();
}

/**
 * 将模型文本解析为 JSON。
 * 非法 JSON 会抛出 invalid_json，便于上层决定是否记录或终止当前回合。
 *
 * @param {string} content 模型原始文本
 * @returns {unknown} 解析后的 JSON 值
 * @throws {LlmError} 文本不是合法 JSON
 */
export function parseJsonContent(content) {
	const normalized = stripMarkdownFence(content);
	try {
		return JSON.parse(normalized);
	} catch (error) {
		throw createLlmError(
			'invalid_json',
			`LLM response is not valid JSON: ${error.message}`,
			{ retryable: false },
		);
	}
}

/**
 * 判断值是否符合轻量 schemaHint 中声明的基础类型。
 *
 * @param {unknown} value 待校验值
 * @param {string} expectedType string、number、boolean、array、object 或 any
 * @returns {boolean}
 */
function valueMatchesType(value, expectedType) {
	switch (expectedType) {
		case 'string':
			return typeof value === 'string';
		case 'number':
			return typeof value === 'number';
		case 'boolean':
			return typeof value === 'boolean';
		case 'array':
			return Array.isArray(value);
		case 'object':
			return value !== null && typeof value === 'object' && !Array.isArray(value);
		case 'any':
			return true;
		default:
			return false;
	}
}

/**
 * 按简化的 schemaHint 递归校验字段类型。
 *
 * 示例：{ message: 'string', shouldEnd: 'boolean' }
 * 该函数不实现 required、枚举、格式或数组元素 Schema 等完整 JSON Schema 能力。
 *
 * @param {unknown} value 待校验的模型 JSON 结果
 * @param {Object} [schema] 字段到预期基础类型或嵌套 schema 的映射
 * @param {string} [path='$'] 当前校验路径，用于生成易定位的错误信息
 * @returns {void}
 * @throws {LlmError} 字段类型不符合 schemaHint
 */
export function validateJsonShape(value, schema = {}, path = '$') {
	if (!schema || Array.isArray(schema) || typeof schema !== 'object') {
		return;
	}

	for (const key in schema) {
		if (!Object.prototype.hasOwnProperty.call(schema, key)) {
			continue;
		}
		const expected = schema[key];
		const actual = value ? value[key] : undefined;
		if (typeof expected === 'string' && !valueMatchesType(actual, expected)) {
			throw createLlmError(
				'invalid_json',
				`LLM JSON field ${path}.${key} must be ${expected}`,
				{ retryable: false },
			);
		}
		if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
			validateJsonShape(actual, expected, `${path}.${key}`);
		}
	}
}
