"""校验 js/data.js 里的拼音数据。运行：python3 tests/check_data.py"""
import json
import pathlib
import sys
import unicodedata

ROOT = pathlib.Path(__file__).resolve().parent.parent
src = (ROOT / "js" / "data.js").read_text(encoding="utf-8")
body = src.split("window.PINYIN_DATA =", 1)[1].strip().rstrip(";")
data = json.loads(body)

TONED = {
    "ā": "a", "á": "a", "ǎ": "a", "à": "a",
    "ō": "o", "ó": "o", "ǒ": "o", "ò": "o",
    "ē": "e", "é": "e", "ě": "e", "è": "e",
    "ī": "i", "í": "i", "ǐ": "i", "ì": "i",
    "ū": "u", "ú": "u", "ǔ": "u", "ù": "u",
    "ǖ": "ü", "ǘ": "ü", "ǚ": "ü", "ǜ": "ü",
}
errors = []


def written(i, f):
    """声母 + 韵母 按书写规则拼出的样子（j q x 后面的 ü 去掉两点）。"""
    if i in ("j", "q", "x") and f.startswith("ü"):
        f = "u" + f[1:]
    return i + f


def tone_vowel(syl):
    """按标调规则，声调应该标在哪个字母上（返回下标）。"""
    for v in "aoe":
        if v in syl:
            return syl.index(v)
    if "iu" in syl:
        return syl.index("iu") + 1
    if "ui" in syl:
        return syl.index("ui") + 1
    for k, ch in enumerate(syl):
        if ch in "iuü":
            return k
    return -1


initials = data["initials"]
finals = data["finals"]
valid = {k: v.split() for k, v in data["valid"].items()}

if set(valid) != set(initials):
    errors.append(f"valid 表的声母和 initials 不一致: {set(valid) ^ set(initials)}")
for i, fs in valid.items():
    for f in fs:
        if f not in finals:
            errors.append(f"valid[{i}] 里有未知韵母 {f}")
    if len(fs) != len(set(fs)):
        errors.append(f"valid[{i}] 有重复韵母")

seen = {}
for lv in data["levels"]:
    name = lv["name"]
    for f in lv["finals"]:
        if f not in finals:
            errors.append(f"{name}: 未知韵母 {f}")
    if lv["goal"] < 1 or not lv["words"]:
        errors.append(f"{name}: goal 或 words 为空")
    for w in lv["words"]:
        h, py, i, f = w["h"], w["py"], w["i"], w["f"]
        tag = f"{name} {h}({py})"
        py = unicodedata.normalize("NFC", py)
        if h in seen:
            errors.append(f"{tag}: 汉字和 {seen[h]} 重复")
        seen[h] = name
        if i not in initials:
            errors.append(f"{tag}: 未知声母 {i}")
            continue
        if f not in lv["finals"]:
            errors.append(f"{tag}: 韵母 {f} 不在本关的韵母按钮里")
        if f not in valid[i]:
            errors.append(f"{tag}: {i}+{f} 不在合法组合表里")
        marks = [k for k, ch in enumerate(py) if ch in TONED]
        plain = "".join(TONED.get(ch, ch) for ch in py)
        if len(marks) != 1:
            errors.append(f"{tag}: 应该正好有一个声调符号，实际 {len(marks)} 个")
        elif marks[0] != tone_vowel(plain):
            errors.append(f"{tag}: 声调标的位置不对")
        if plain != written(i, f):
            errors.append(f"{tag}: 拼音去掉声调是 {plain}，但 {i}+{f} 应该写成 {written(i, f)}")

total = sum(len(lv["words"]) for lv in data["levels"])
if errors:
    print("\n".join(errors))
    print(f"\n✗ {len(errors)} 个问题")
    sys.exit(1)
print(f"✓ {len(data['levels'])} 关、{total} 个字，全部校验通过")
