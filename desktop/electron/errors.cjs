// Only explicitly written, user-friendly messages may cross the IPC boundary.
class UserError extends Error {
    constructor(message, options) {
        super(message, options);
        this.name = "UserError";
    }
}

function handleRequest(fallbackMessage, handler) {
    return async (...args) => {
        try {
            return { ok: true, data: await handler(...args) };
        } catch (error) {
            if (error instanceof UserError) {
                if (error.cause) console.error(error.message, error.cause);
                return { ok: false, error: error.message };
            }

            console.error(fallbackMessage, error);
            return { ok: false, error: fallbackMessage };
        }
    };
}

module.exports = { UserError, handleRequest };
