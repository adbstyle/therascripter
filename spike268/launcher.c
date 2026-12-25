// VERSUCHSCODE zu Issue #268: Starter, der als Elternprozess stehen bleibt.
// Wird ad hoc mit der Kennung com.anthropic.claudefordesktop signiert.
#include <sys/wait.h>
#include <unistd.h>
int main(int argc, char **argv) {
  if (argc < 2) return 64;
  pid_t pid = fork();
  if (pid == 0) {
    execv(argv[1], argv + 1);
    _exit(127);
  }
  close(0);
  close(1);
  int status = 0;
  waitpid(pid, &status, 0);
  return WIFEXITED(status) ? WEXITSTATUS(status) : 1;
}
