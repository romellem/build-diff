const CHANGED_FILES_BLACKLIST = require('./diff-blacklist');

const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify, styleText } = require('node:util');
const execFilePromise = promisify(execFile);

// GNU diff can quote the directory and the entry separately, e.g. Only in 'new/a b': 'c d'.
function unquotePath(value) {
	return value.replace(/^(['"])(.+)\1$/, '$2').replaceAll("'\\''", "'");
}

function onlyInPaths(lines, directory) {
	const root = directory.replace(/\/+$/, '');
	const prefix = `Only in ${root}: `;
	const paths = [];
	for (const line of lines) {
		if (line.startsWith(prefix)) {
			paths.push(unquotePath(line.slice(prefix.length)));
			continue;
		}

		// A quoted parent may itself contain the ": " separator.
		const match = /^Only in ('.*?'|".*?"|.*?): (.*)$/.exec(line);
		if (!match) continue;

		// Match a whole directory, so "build" does not also match "build-old".
		const parent = unquotePath(match[1]);
		if (parent !== root && !parent.startsWith(root + '/')) continue;
		const name = unquotePath(match[2]);
		paths.push(path.join(parent.slice(root.length + 1), name));
	}
	return paths;
}

// diff -r reports a new directory once, without listing its contents.
async function listAddedFiles(root, paths, blacklist) {
	const files = [];
	async function visit(file, entry) {
		if (blacklist.includes(file)) return;

		const fullPath = path.join(root, file);
		const info = entry ?? (await fs.lstat(fullPath));
		if (!info.isDirectory()) {
			files.push(file);
			return;
		}

		for (const child of await fs.readdir(fullPath, { withFileTypes: true })) {
			await visit(path.join(file, child.name), child);
		}
	}

	for (const file of paths) await visit(file);
	return files;
}

/**
 * Computes the differences between two directories and returns an object listing those differences.
 *
 * @param {String} build_old Path of old directory.
 * @param {String} build_new Path of new directory.
 * @param {Array} [options.blacklist] Array of files to ignore during the diff. Defaults to list from './diff-blacklist.js'
 * @param {Boolean} [options.log] Logs progress when true; defaults to true.
 * @returns {Object} Returns an object with `filesAdded`, `filesUpdated`, and `filesDeleted` keys, the values of of which are arrays of file paths.
 */
const diffDirectories = async (
	build_old,
	build_new,
	{ blacklist = CHANGED_FILES_BLACKLIST, quiet = false } = {}
) => {
	let diff_result;

	try {
		!quiet && process.stdout.write(styleText('yellow', 'Diffing directories... '));
		// Parse English messages and keep UTF-8 names intact even under the C locale.
		diff_result = await execFilePromise('diff', ['-q', '-r', '--', build_old, build_new], {
			env: { ...process.env, LC_ALL: 'C.UTF-8' },
		});
	} catch (error) {
		/**
		 * `diff` exits with code '1' (an error) when it finds differences. But this is actually what we want!
		 * If we have something other than 1, then quit our program. Otherwise, get our stdout and carry on.
		 */
		if (error.code === 1) {
			diff_result = { stdout: error.stdout };
		} else {
			console.error(
				styleText('red', '\nThere was an error running the "diff" process:\n', {
					stream: process.stderr,
				}),
				error
			);
			process.exit(1);
		}
	}

	!quiet && console.log(styleText('green', 'Done'));

	!quiet && process.stdout.write(styleText('yellow', 'Parsing diff results... '));

	/**
	 * @note Documentation notes on `diff` program output:
	 *
	 * We are passing in the `-q` and `-r` options, which means we only output
	 * the file names that are different, and we recursively look through the directories
	 * for any differences (respectively).
	 *
	 * There are 3 variations on what the output could be:
	 *
	 * 1. New files
	 * 2. Deleted files
	 * 3. Updated
	 *
	 * Four our builds (under S3), we no longer differentiate between _updated_ and _new_
	 * files, so we only care about those that are _deleted_, and those that have _changed_.
	 *
	 * Note that in the below examples, `build-new` and `build-old` will be replaced by whatever
	 * arguments you passed into the your `build_new` and `build_old` variables / arguments above.
	 *
	 * If a file is **new**, its output will look like
	 *
	 *     Only in build-new: a-newly-added-file.txt
	 *     Only in build-new/existing-dir: a-newly-added-file-within-a-directory.txt
	 *     Only in build-new: a-newly-added-directory
	 *
	 * If a file is **deleted**, its output will look like
	 *
	 *     Only in build-old: a-deleted-file.txt
	 *     Only in build-old/existing-dir: a-deleted-file-within-a-directory.txt
	 *     Only in build-old: a-deleted-directory
	 *
	 * And if a file has been **updated**, its output will look like
	 *
	 *     Files build-old/file.txt and build-new/file.txt differ
	 *     Files build-old/existing-dir/other-file.txt and build-new/existing-dir/other-file.txt differ
	 */
	let diff_output = diff_result.stdout;
	let diff_output_array = diff_output.split('\n').filter((v) => v);

	const files_updated_regex = new RegExp(`^Files (.*?) and (.*?) differ$`, 'i');

	// Calculate what files were deleted, added, or updated
	let files_deleted = onlyInPaths(diff_output_array, build_old);
	const added_paths = onlyInPaths(diff_output_array, build_new);
	const files_added = await listAddedFiles(build_new, added_paths, blacklist);
	let files_updated = diff_output_array.filter((line) => files_updated_regex.test(line));

	files_updated = files_updated.map((line) => {
		// `old_path` and `new_path` only differ in their leading directory string. Otherwise, the file pathname is the same.
		let [_match, old_path] = files_updated_regex.exec(line);

		return path.relative(build_old, unquotePath(old_path));
	});

	// Added paths are filtered during traversal so we can skip entire directories.
	files_updated = files_updated.filter((file) => !blacklist.includes(file));
	files_deleted = files_deleted.filter((file) => !blacklist.includes(file));

	// Sort all files alphabetically
	files_added.sort();
	files_updated.sort();
	files_deleted.sort();

	!quiet && console.log(styleText('green', 'Done'));

	return {
		filesAdded: files_added,
		filesUpdated: files_updated,
		filesDeleted: files_deleted,
	};
};

module.exports = diffDirectories;
