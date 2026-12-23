# Source this before git or gh commands that contact GitHub: . .claude/skills/push-pr/scripts/github-https.sh
# Reaches this repo's origin over HTTPS with the gh login, so no SSH key is needed.
# It lasts for the current shell only and changes no git settings.
unset GIT_CONFIG_COUNT
export GIT_CONFIG_KEY_0=url.https://github.com/egovernments/hcm-hackathon.git.insteadOf
GIT_CONFIG_VALUE_0=$(git config --local remote.origin.url)
export GIT_CONFIG_VALUE_0
export GIT_CONFIG_KEY_1=credential.https://github.com.helper GIT_CONFIG_VALUE_1=
export GIT_CONFIG_KEY_2=credential.https://github.com.helper GIT_CONFIG_VALUE_2='!gh auth git-credential'
export GIT_CONFIG_COUNT=3 GIT_TERMINAL_PROMPT=0
