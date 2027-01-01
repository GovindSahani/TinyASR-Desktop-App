const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);

async function runLocalProcess(executable, args, options) {
    const pending = execFileAsync(executable, args, options);
    // An abort can reject the promise before the process has released its files.
    const closed = pending.child
        ? new Promise((resolve) => pending.child.once("close", resolve))
        : Promise.resolve();
    try {
        return await pending;
    } finally {
        await closed;
    }
}

module.exports = { runLocalProcess };
