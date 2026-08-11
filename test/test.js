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

	it('should find new folders', async () => {
		let { old_dir, new_dir } = PATHS_LOOKUP['new-folder'];
		const result = await diffDirectories(old_dir, new_dir, { quiet: true });

		assert.strictEqual(result[FILES_ADDED].length, 1);
		assert.strictEqual(result[FILES_DELETED].length, 0);
		assert.strictEqual(result[FILES_UPDATED].length, 0);
	});

	// @todo Remove this test once we _do_ return all files within new folders
	it('should find new folders but not report all new files within that new folder', async () => {
		let { old_dir, new_dir } = PATHS_LOOKUP['new-folder-with-many-new-files'];
		const result = await diffDirectories(old_dir, new_dir, { quiet: true });

		// New folder contains 3 files, but just gets reported as one new folder
		assert.strictEqual(result[FILES_ADDED].length, 1);
		assert.strictEqual(result[FILES_DELETED].length, 0);
		assert.strictEqual(result[FILES_UPDATED].length, 0);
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

		// 1 new file + 1 new folder
		assert.strictEqual(result[FILES_ADDED].length, 2);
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

	it('should copy a newly added directory recursively', async () => {
		const output = 'new_folder_output';
		let { old_dir, new_dir } = PATHS_LOOKUP['new-folder-with-many-new-files'];

		try {
			await cmd.execute(bin, ['--output', output, old_dir, new_dir]);
		} catch (err) {
			assert.ifError(err);
		}

		const copiedFile = path.resolve(__dirname, `../${output}/sub/file-1.txt`);
		assert.ok(await pathExists(copiedFile));

		await fs.rm(path.resolve(__dirname, `../${output}`), { recursive: true });
		await fs.rm(path.resolve(__dirname, `../${output}.zip`));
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
