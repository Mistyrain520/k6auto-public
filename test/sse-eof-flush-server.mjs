import http from 'node:http';

const port = Number(process.env.SSE_EOF_MOCK_PORT || 18081);

function beginSse(res) {
	res.writeHead(200, {
		'Content-Type': 'text/event-stream',
		'Cache-Control': 'no-cache',
		Connection: 'keep-alive',
	});
}

function writePrefixEvents(res, mode) {
	res.write(`event: meta\ndata: {"mode":"${mode}","request_id":"local-request"}\n\n`);
	res.write('event: delta\ndata: {"text":"local stream"}\n\n');
}

const server = http.createServer((req, res) => {
	if (req.method !== 'POST' || !['/normal', '/missing-final-blank-line'].includes(req.url)) {
		res.writeHead(404, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify({ error: 'not found' }));
		return;
	}

	req.resume();
	req.on('end', () => {
		beginSse(res);
		writePrefixEvents(res, req.url.slice(1));

		const doneData = '{"request_id":"local-request","chat_no":"local-chat","room_id":1000010}';
		if (req.url === '/normal') {
			// Three complete SSE events: the final event has a blank-line terminator.
			res.write(`event: done\ndata: ${doneData}\n\n`);
		} else {
			// The final event ends with one newline but no required blank line.
			res.write(`event: done\ndata: ${doneData}\n`);
		}
		res.end();
	});
});

server.listen(port, '127.0.0.1', () => {
	console.log(`SSE EOF flush mock listening on http://127.0.0.1:${port}`);
});
