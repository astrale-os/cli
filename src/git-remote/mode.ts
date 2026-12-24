/**
 * The internal mode `git-remote-astrale` runs: `astrale __git-remote-helper <remote> <url>`. Its
 * stdout belongs to git's remote-helper protocol, so it never loads the command program, which may
 * print notices there.
 */
export const GIT_REMOTE_HELPER_MODE = '__git-remote-helper'
