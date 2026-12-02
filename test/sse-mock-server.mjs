import http from 'node:http';

const port = Number(process.env.SSE_MOCK_PORT || 18080);
const requestStats = {
	error: 0,
};

function startSse(res) {
	res.writeHead(200, {
		'Content-Type': 'text/event-stream',
		'Cache-Control': 'no-cache',
		Connection: 'keep-alive',
	});
}

const server = http.createServer((req, res) => {
	let body = '';
	req.on('data', chunk => {
		body += chunk;
	});
	req.on('end', () => {
		if (req.url === '/stats') {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify(requestStats));
			return;
		}

		if (req.url === '/events') {
			startSse(res);
			res.write('id: 1\nevent: message\ndata: {"delta":"雨夜"}\n\n');
			res.write('id: 2\nevent: message\ndata: {"delta":"的门"}\n\n');
			res.write('id: 3\nevent: message\ndata: {"delta":"打开了。"}\n\n');
			res.write('data: [DONE]\n\n');
			res.end();
			return;
		}

		if (req.url === '/done') {
			startSse(res);
			res.write('event: message\ndata: {"text":"流式正文"}\n\n');
			res.write(
				'event: done\n'
				+ 'data: {"content":"最终正文","terminal_marker":"DONE_RAW_ONLY"}\n\n',
			);
			res.end();
			return;
		}

		if (req.url === '/error') {
			requestStats.error += 1;
			startSse(res);
			res.write(
				'event: error\n'
				+ 'data: {"code":32011,"message":"The story engine returned an invalid response.","retryable":true}\n\n',
			);
			res.end();
			return;
		}

		if (req.url === '/message-with-code') {
			startSse(res);
			res.write(
				'event: message\n'
				+ 'data: {"code":32011,"message":"ordinary message"}\n\n',
			);
			res.end();
			return;
		}

		res.writeHead(404, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify({ error: 'not found' }));
	});
});

server.listen(port, '127.0.0.1', () => {
	console.log(`SSE mock listening on http://127.0.0.1:${port}/events`);
});
