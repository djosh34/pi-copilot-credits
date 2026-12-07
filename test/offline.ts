// Test only: sends every request that is not to localhost to the fake server instead, as /<host><path>.
export default function offline() {
	const fake = `http://127.0.0.1:${process.env.FAKE_PORT}`;
	const real = globalThis.fetch;
	globalThis.fetch = Object.assign((input: RequestInfo | URL, init?: RequestInit) => {
		const req = new Request(input, init);
		const url = new URL(req.url);
		if (url.origin === fake) return real(req);
		return real(new Request(`${fake}/${url.host}${url.pathname}${url.search}`, req));
	}, real);
}
