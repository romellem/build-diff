/**
 * @see https://medium.com/@zorrodg/integration-tests-on-node-js-cli-part-1-why-and-how-fa5b1ba552fe
 */
const { spawn, fork } = require('child_process');

function createProcess(processPath, args = [], env = null) {
	args = [processPath].concat(args);

	return spawn('node', args, {
		env: Object.assign(
			{
				NODE_ENV: 'test',
			},
			env
		),
	});
}

function createFork(processPath, args = [], env = null) {
	const new_env = Object.assign(
		{},
		process.env,
		{
			NODE_ENV: 'test',
		},
		env
	);

	return fork(processPath, args, {
		env: new_env,
		silent: true,
	});
}

function execute(processPath, args = [], opts = {}) {
	const { env = null } = opts;
	const childProcess = createFork(processPath, args, env);
	childProcess.stdin.setEncoding('utf-8');
	let stdout = '';
	let stderr = '';

	const promise = new Promise((resolve, reject) => {
		childProcess.stdout.on('data', (chunk) => {
			stdout += chunk;
		});
		childProcess.stderr.on('data', (chunk) => {
			stderr += chunk;
		});
		childProcess.on('error', reject);
		childProcess.on('close', () => {
			if (stderr) {
				reject(stderr);
				return;
			}

			resolve(stdout);
		});
	});
	return promise;
}

module.exports = { execute };
