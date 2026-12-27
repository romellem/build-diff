const fs = require('node:fs/promises');
const { describe, it } = require('node:test');
const path = require('node:path');
const assert = require('node:assert');
const diffDirectories = require('../src/gen-diff-object');
const DEFAULT_BLACKLIST = require('../src/diff-blacklist');
const cmd = require('./cmd');
const bin = path.resolve(__dirname, '../index.js');

// @todo ensure `diff` binary is installed an available

const PATHS_LOOKUP = require('./folders-to-compare/paths-lookup');

const FILES_ADDED = 'filesAdded';
const FILES_DELETED = 'filesDeleted';
const FILES_UPDATED = 'filesUpdated';
const RESULTS_KEYS = [FILES_ADDED, FILES_DELETED, FILES_UPDATED];

describe('`diffDirectories` method', () => {
	it('should return three keys: `filesAdded`, `filesDeleted`, and `filesUpdated`', async () => {
		let { old_dir, new_dir } = PATHS_LOOKUP['no-change'];
		const result = await diffDirectories(old_dir, new_dir, { quiet: true });
		let keys = Object.keys(result);
		keys.sort();

		assert.deepEqual(keys, RESULTS_KEYS);
	});

	it('should return empty arrays when no differences are found', async () => {
		let { old_dir, new_dir } = PATHS_LOOKUP['no-change'];
		const result = await diffDirectories(old_dir, new_dir, { quiet: true });

		for (const key of RESULTS_KEYS) {
			assert.strictEqual(result[key].length, 0);
		}
	});

	it('should find new files', async () => {
		let { old_dir, new_dir } = PATHS_LOOKUP['new-file'];
		const result = await diffDirectories(old_dir, new_dir, { quiet: true });

		assert.strictEqual(result[FILES_ADDED].length, 1);
		assert.strictEqual(result[FILES_DELETED].length, 0);
		assert.strictEqual(result[FILES_UPDATED].length, 0);
	});

	it('should report the file inside a new folder', async () => {
		let { old_dir, new_dir } = PATHS_LOOKUP['new-folder'];
		const result = await diffDirectories(old_dir, new_dir, { quiet: true });

		assert.deepStrictEqual(result[FILES_ADDED], [path.join('sub', 'file.txt')]);
		assert.strictEqual(result[FILES_DELETED].length, 0);
		assert.strictEqual(result[FILES_UPDATED].length, 0);
	});

	it('should report every file inside a new folder in sorted order', async () => {
		let { old_dir, new_dir } = PATHS_LOOKUP['new-folder-with-many-new-files'];
		const result = await diffDirectories(old_dir, new_dir, { quiet: true });

		assert.deepStrictEqual(result[FILES_ADDED], [
			path.join('sub', 'file-1.txt'),
			path.join('sub', 'file-2.txt'),
			path.join('sub', 'file-3.txt'),
		]);
		assert.strictEqual(result[FILES_DELETED].length, 0);
		assert.strictEqual(result[FILES_UPDATED].length, 0);
	});

	it('should skip empty folders and blacklisted paths inside new folders', async (t) => {
		const root = await fs.mkdtemp('build-diff-');
		t.after(() => fs.rm(root, { recursive: true }));
		const old_dir = path.join(root, 'old');
		const new_dir = path.join(root, 'new');
		await fs.mkdir(old_dir);
		await fs.mkdir(path.join(new_dir, 'sub', 'empty'), { recursive: true });
		await fs.mkdir(path.join(new_dir, 'sub', 'nested'));
		await fs.mkdir(path.join(new_dir, 'sub', 'ignored'));
		await fs.writeFile(path.join(new_dir, 'sub', 'nested', 'a file.txt'), '');
		await fs.writeFile(path.join(new_dir, 'sub', 'skip.txt'), '');
		await fs.writeFile(path.join(new_dir, 'sub', 'ignored', 'skip.txt'), '');

		const result = await diffDirectories(old_dir, new_dir, {
			quiet: true,
			blacklist: [path.join('sub', 'skip.txt'), path.join('sub', 'ignored')],
		});
		assert.deepStrictEqual(result[FILES_ADDED], [path.join('sub', 'nested', 'a file.txt')]);
	});

	it('should distinguish a new build from an old build with the same prefix', async (t) => {
		const root = await fs.mkdtemp('build-diff-');
		t.after(() => fs.rm(root, { recursive: true }));
		const old_dir = path.join(root, 'build-old');
		const new_dir = path.join(root, 'build');
		await fs.mkdir(old_dir);
		await fs.writeFile(path.join(old_dir, 'gone.txt'), '');
		await fs.mkdir(path.join(new_dir, 'sub'), { recursive: true });
		await fs.writeFile(path.join(new_dir, 'sub', 'new.txt'), '');

		const result = await diffDirectories(old_dir, new_dir, { quiet: true });
		assert.deepStrictEqual(result[FILES_DELETED], ['gone.txt']);
		assert.deepStrictEqual(result[FILES_ADDED], [path.join('sub', 'new.txt')]);
	});

	it('should expand a new directory with spaces under an existing directory', async (t) => {
		const root = await fs.mkdtemp('build-diff-');
		t.after(() => fs.rm(root, { recursive: true }));
		const old_dir = path.join(root, 'old');
		const new_dir = path.join(root, 'new');
		const folder = path.join('shared assets', 'new folder');
		await fs.mkdir(path.join(old_dir, 'shared assets'), { recursive: true });
		await fs.mkdir(path.join(new_dir, folder), { recursive: true });
		await fs.writeFile(path.join(new_dir, folder, 'a file.txt'), 'contents');

		const result = await diffDirectories(old_dir, new_dir, { quiet: true });
		assert.deepStrictEqual(result[FILES_ADDED], [path.join(folder, 'a file.txt')]);
	});

	it('should keep UTF-8 directory names under the C locale', async (t) => {
		const root = await fs.mkdtemp('build-diff-');
		t.after(() => fs.rm(root, { recursive: true }));
		const old_dir = path.join(root, 'old');
		const new_dir = path.join(root, 'new');
		await fs.mkdir(old_dir);
		await fs.mkdir(path.join(new_dir, '图片'), { recursive: true });
		await fs.writeFile(path.join(new_dir, '图片', 'icon.svg'), 'icon');

		const locale = process.env.LC_ALL;
		t.after(() => {
			if (locale === undefined) delete process.env.LC_ALL;
			else process.env.LC_ALL = locale;
		});
		process.env.LC_ALL = 'C';
		const result = await diffDirectories(old_dir, new_dir, { quiet: true });
		assert.deepStrictEqual(result[FILES_ADDED], [path.join('图片', 'icon.svg')]);
	});

	it('should handle a build directory containing the diff separator', async (t) => {
		const root = await fs.mkdtemp('build-diff-');
		t.after(() => fs.rm(root, { recursive: true }));
		const old_dir = path.join(root, 'old');
		const new_dir = path.join(root, 'new: build');
		await fs.mkdir(old_dir);
		await fs.mkdir(path.join(new_dir, 'sub'), { recursive: true });
		await fs.writeFile(path.join(new_dir, 'sub', 'file.txt'), 'contents');

		const result = await diffDirectories(old_dir, new_dir, { quiet: true });
		assert.deepStrictEqual(result[FILES_ADDED], [path.join('sub', 'file.txt')]);
	});

	it('should find updated files', async () => {
		let { old_dir, new_dir } = PATHS_LOOKUP['updated-file'];
		const result = await diffDirectories(old_dir, new_dir, { quiet: true });

		assert.strictEqual(result[FILES_ADDED].length, 0);
		assert.strictEqual(result[FILES_DELETED].length, 0);
		assert.strictEqual(result[FILES_UPDATED].length, 1);
	});

	it('should find deleted files', async () => {
		let { old_dir, new_dir } = PATHS_LOOKUP['deleted-file'];
		const result = await diffDirectories(old_dir, new_dir, { quiet: true });

		assert.strictEqual(result[FILES_ADDED].length, 0);
		assert.strictEqual(result[FILES_DELETED].length, 1);
		assert.strictEqual(result[FILES_UPDATED].length, 0);
	});

	it('should handle new/updated/deleted all at once', async () => {
		let { old_dir, new_dir } = PATHS_LOOKUP['all-combinations'];
		const result = await diffDirectories(old_dir, new_dir, { quiet: true });

		assert.deepStrictEqual(result[FILES_ADDED], ['new.txt', path.join('sub', 'file.txt')]);
		assert.strictEqual(result[FILES_DELETED].length, 1);
		assert.strictEqual(result[FILES_UPDATED].length, 1);
	});

	// @todo support regex/globs instead of exact matches
	it('should ignore updated files on blacklist', async () => {
		let { old_dir, new_dir } = PATHS_LOOKUP['blacklist-file'];
		let result = await diffDirectories(old_dir, new_dir, { quiet: true });

		assert.strictEqual(result[FILES_ADDED].length, 0);
		assert.strictEqual(result[FILES_DELETED].length, 0);
		assert.strictEqual(result[FILES_UPDATED].length, 1);

		// Run diff again, but ignore 'file.txt'
		result = await diffDirectories(old_dir, new_dir, {
			quiet: true,
			blacklist: [...DEFAULT_BLACKLIST, 'file.txt'],
		});

		// With blacklist, we shouldn't have any diffs
		assert.strictEqual(result[FILES_ADDED].length, 0);
		assert.strictEqual(result[FILES_DELETED].length, 0);
		assert.strictEqual(result[FILES_UPDATED].length, 0);
	});
});

describe('Command Line usage', () => {
	it('should use "build_for_upload" as default output dir', async () => {
		const output = 'build_for_upload';
		let { old_dir, new_dir } = PATHS_LOOKUP['blacklist-file'];
		try {
			await cmd.execute(bin, [old_dir, new_dir]);
		} catch (err) {
			assert.ifError(err);
		}

		const dir = path.resolve(__dirname, `../${output}`);
		const zip = path.resolve(__dirname, `../${output}.zip`);
		let build_folder_exists = await pathExists(dir);
		let build_zip_exists = await pathExists(zip);
		assert.ok(build_folder_exists);
		assert.ok(build_zip_exists);

		await fs.rm(dir, { recursive: true });
		await fs.rm(zip);
	});

	it('should accept custom output dirs', async () => {
		const output = 'custom_output';
		let { old_dir, new_dir } = PATHS_LOOKUP['blacklist-file'];

		// Test both `-o` and `--output`
		for (let cli_arg of ['-o', '--output']) {
			try {
				await cmd.execute(bin, [cli_arg, output, old_dir, new_dir]);
			} catch (err) {
				assert.ifError(err);
			}

			const dir = path.resolve(__dirname, `../${output}`);
			const zip = path.resolve(__dirname, `../${output}.zip`);
			let build_folder_exists = await pathExists(dir);
			let build_zip_exists = await pathExists(zip);
			assert.ok(build_folder_exists);
			assert.ok(build_zip_exists);

			await fs.rm(dir, { recursive: true });
			await fs.rm(zip);
		}
	});

	it('should list and copy every file in a newly added directory', async (t) => {
		const output = await fs.mkdtemp('new_folder_output-');
		let { old_dir, new_dir } = PATHS_LOOKUP['new-folder-with-many-new-files'];
		t.after(() => fs.rm(output, { recursive: true, force: true }));
		t.after(() => fs.rm(output + '.zip', { force: true }));

		const stdout = await cmd.execute(bin, ['-q', '-j', '--output', output, old_dir, new_dir]);
		const { filesChanged } = JSON.parse(stdout);
		assert.deepStrictEqual(filesChanged, [
			path.join('sub', 'file-1.txt'),
			path.join('sub', 'file-2.txt'),
			path.join('sub', 'file-3.txt'),
		]);
		for (const file of filesChanged) {
			assert.deepStrictEqual(
				await fs.readFile(path.join(output, file)),
				await fs.readFile(path.join(new_dir, file))
			);
		}
	});
});

async function pathExists(target) {
	try {
		await fs.access(target);
		return true;
	} catch {
		return false;
	}
}
