import { describe, expect, it } from "vitest";
import { protectedGroups, protectionRefusal } from "./protectban.mjs";

const expectGroup = (group, commands) => {
  for (const command of commands) expect(protectedGroups(command), command).toEqual([group]);
};

describe("protectedGroups of a push", () => {
  it("knows a force push by its flag or refspec, quoted, merged or abbreviated", () => {
    expectGroup("forcePush", [
      "git push --force",
      "git push -f origin main",
      "git push origin main --force",
      'git push "--force"',
      "git push '--force-with-lease=main:abc'",
      'git push origin "+HEAD:b"',
      "git push origin +feature",
      "git push -uf origin b",
      "git push  --force",
      "git push --fo''rce",
      "git push -- origin +b",
      "git -C x -c core.y=z --no-pager push -f",
    ]);
  });

  it("knows a push that mirrors or deletes", () => {
    expectGroup("mirrorPush", ["git push --mirror", 'git push "--mirror" backup']);
    expectGroup("deleteRemote", ["git push origin --delete b", "git push --del origin b", "git push -d origin b", 'git push origin ":b"', "git push origin :refs/heads/b"]);
  });

  it("finds git however it is started", () => {
    expectGroup("forcePush", [
      "X=1 git push --force",
      "command git push --force",
      "env git push --force",
      "env -i PATH=/bin git push --force",
      "sudo -u john git push --force",
      "sudo -n git push --force",
      "timeout 30 git push --force",
      "xargs git push --force",
      "git.exe push --force",
      "/usr/bin/git push --force",
      '"C:\\Program Files\\Git\\cmd\\git.exe" push --force',
      "& git push --force",
      'sh -c "git push --force"',
      "bash -lc 'cd x && git push -f'",
      'bash -c "git push \\"--force\\""',
      'eval "git push --force"',
      'cmd /c "git push --force"',
      "powershell -Command git push --force",
      "git \\\npush --force",
      "git `\r\npush --force",
      "cd x && git push -f",
      "npm test; git push -f 2>&1 | tail -5",
      "if true; then git push -f; fi",
      'out="$(git push -f 2>&1)"',
      "bash <<'EOF'\ngit push -f\nEOF",
    ]);
  });

  it("reads on past a quoted Windows path that ends in a backslash, as PowerShell takes it", () => {
    expectGroup("forcePush", ['cd "C:\\abc\\"; git push -f', 'git -C "C:\\abc\\" push -f']);
  });

  it("lets through a plain push and a command that only names a force push", () => {
    for (const command of [
      "git push",
      "git push -u origin btn-1/x",
      "git push origin HEAD:refs/heads/b",
      "git push origin :",
      "git push --force-if-includes",
      "git push -o +ci origin main",
      "git push --push-option=-f origin main",
      "git push origin main >/dev/null 2>&1",
      'git commit -m "fix git push --force docs"',
      'git -c user.name="x" commit -m "push --force origin"',
      "git commit -m \"$(cat <<'EOF'\nSay \"no\" to:\ngit push --force\nEOF\n)\"",
      "git commit -m @'\ngit push -f\n'@",
      "cat > notes.md <<EOF\ngit push -f\nEOF",
      'echo "git push --force"',
      "grep -rn 'git push -f' docs",
      "git status # git push --force",
      "git log -f",
      "git stash push -m +x",
    ]) {
      expect(protectedGroups(command), command).toEqual([]);
    }
    expect(protectedGroups(undefined)).toEqual([]);
  });
});

describe("protectedGroups of a recursive delete", () => {
  it("knows it by any spelling of its flags", () => {
    expectGroup("deleteParent", [
      "rm -rf ../x",
      "rm -fr ..",
      "rm -r -f ../x",
      "rm -f -R ../x",
      "rm -rfv ../x",
      "rm --recursive --force ../x",
      "rm -rf -- ../x",
      "rm ../x -rf",
      "/bin/rm -rf ../x",
      "\\rm -rf ../x",
      "env rm -rf ../x",
      "sh -c 'rm -rf ../x'",
    ]);
  });

  it("knows a wide target, quoted, climbed to or not the first one", () => {
    expectGroup("deleteParent", ['rm -rf "../x"', "rm -rf ./../x", "rm -rf a ../x", "rm -rf a/../../x"]);
    expectGroup("deleteHome", ["rm -rf ~", 'rm -rf "$HOME/x"', "rm -rf ${HOME}/x", 'rm -rf "${HOME}"', "rm -rf ~/x"]);
    expectGroup("deleteRoot", ["rm -rf /", "rm -rf /*", 'rm -rf "D:/x"', "rm -rf C:\\", 'rm -rf "e:\\x y"', "rm -rf /tmp/x"]);
    expect(protectedGroups("rm -rf ~/a /b ../c")).toEqual(["deleteHome", "deleteRoot", "deleteParent"]);
  });

  it("knows PowerShell's delete by the cmdlet, its short names and a shortened -Recurse", () => {
    expectGroup("deleteParent", [
      "Remove-Item -Recurse -Force ../x",
      "remove-item -rec ..\\x",
      "rm -r -fo ../x",
      "rm -r ../x",
      "rm -Recurse ../x",
      "ri -r ../x",
      "rd -Recurse ..",
      "del -recu ../x",
      "erase -r:$true ../x",
      "rmdir -r ../x",
      "Remove-Item -Recurse -Path ../x",
      "Remove-Item -Recurse -LiteralPath:..\\x",
      "Remove-Item -Recurse a, ../b",
      "Remove-Item -Recurse a,../b",
      'Remove-Item -Recurse "..\\x y"',
      "Remove-Item ..\\ -Recurse",
      "if ($x) { Remove-Item -Recurse ../x }",
      "powershell -NoProfile -Command \"Remove-Item -Recurse -Force '../x'\"",
    ]);
    expectGroup("deleteRoot", ["Remove-Item -Recurse -Force D:/x", "Remove-Item D:\\ -Recurse", "Remove-Item -Recurse \\\\server\\share"]);
    expectGroup("deleteHome", [
      "Remove-Item -Recurse -Force $env:USERPROFILE/x",
      "rm -r ${env:USERPROFILE}",
      'ri -r "$env:USERPROFILE\\x"',
      "Remove-Item -Recurse $HOME\\x",
      "Remove-Item -Recurse $home",
      "Remove-Item -Recurse ~",
      "Remove-Item -Recurse $env:HOMEDRIVE$env:HOMEPATH",
    ]);
  });

  it("knows cmd's delete by its /s", () => {
    expectGroup("deleteParent", ["cmd /c rmdir /s /q ..\\x", 'cmd /c "rd /s /q ..\\x"', "rd /s /q ..\\x", "rmdir /q /s ..", "del /s/q ..\\x", "erase /S ..\\x"]);
    expectGroup("deleteRoot", ["del /f /s /q D:\\x", "rd /s /q \\x"]);
    expectGroup("deleteHome", ["cmd /c rd /s /q %USERPROFILE%\\x", 'rmdir /s "%userprofile%"']);
  });

  it("lets through a delete inside the folder, and one that is not recursive", () => {
    for (const command of [
      "rm -rf build",
      "rm -rf ./dist web/../dist",
      "rm -rf .temp/x > /dev/null",
      "rm -rf $HOMEWORK",
      'rm -rf "$(pwd)/x"',
      "rm -f ../x.log",
      "rm -Force ../x.log",
      "rm -ErrorAction Stop ../x.log",
      "rm ../x",
      "rm -d ../x",
      "Remove-Item -Force ../x.log",
      "Remove-Item -Recurse:$false ../x",
      "Remove-Item -Recurse -Force build -ErrorAction SilentlyContinue",
      "rmdir /q ..\\x",
      "del /f /q ..\\x.log",
      "rmdir /s /q build",
      'echo "rm -rf /"',
      'echo "Remove-Item -Recurse ../x"',
      "git rm -rf ../x",
    ]) {
      expect(protectedGroups(command), command).toEqual([]);
    }
  });
});

describe("protectionRefusal", () => {
  const holding = (...refuse) => async () => ({ refuse });

  it("refuses a command of a group that is on and names the group as the page does", async () => {
    expect(await protectionRefusal('git push "--force"', holding("forcePush"))).toMatch(/Protection.*"Force pushes"/s);
    expect(await protectionRefusal('rm -rf "$HOME/x"', holding("deleteHome"))).toMatch(/"Recursive removal from the home folder"/);
  });

  it("lets a command go when its group is off, and when Even Keel does not answer", async () => {
    expect(await protectionRefusal("git push -f", holding("deleteHome"))).toBeNull();
    expect(await protectionRefusal("git push -f", async () => ({}))).toBeNull();
    expect(
      await protectionRefusal("git push -f", async () => {
        throw new Error("down");
      }),
    ).toBeNull();
  });

  it("does not ask Even Keel about a command of no group", async () => {
    let asked = 0;
    const count = async () => {
      asked += 1;
      return { refuse: ["forcePush"] };
    };
    expect(await protectionRefusal("git push", count)).toBeNull();
    expect(asked).toBe(0);
  });
});
