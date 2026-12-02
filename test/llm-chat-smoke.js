import { callLlm } from '../capabilities/llm/caller.js';
import Assertions from '../tool/assertion.js';

export const options = {
	vus: 1,
	iterations: 1,
};

export default function () {
	const question = '今天天气如何？';
	const response = callLlm({
		profile: 'userSimulator',
		group: 'llm.smoke',
		casename: 'deepseek_weather_smoke',
		// 通过环境变量控制是否写 Allure，便于验证业务层的 isNotLog 开关。
		isNotLog: __ENV.LLM_IS_NOT_LOG === '1',
		messages: [
			{
				role: 'system',
				content: '你是一个简洁的中文助手。',
			},
			{
				role: 'user',
				content: question,
			},
		],
		metadata: {
			test: 'llm-chat-smoke',
		},
		extraAssertions: ({ result }) => [
			Assertions.equals(result.finishReason, 'stop', 'finishReason'),
		],
	});

	console.log(`问题：${question}`);
	console.log(`模型：${response.model}`);
	console.log(`回复：${response.content}`);
	console.log(`耗时：${response.latencyMs}ms`);
	console.log(`Token：${JSON.stringify(response.usage)}`);
	console.log(`请求次数：${response.attempts.length}`);
}
