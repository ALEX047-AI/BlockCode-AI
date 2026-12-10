"""Отчёт по оценкам: модуль statistics, string, %-форматирование, словари списков."""

import statistics
import string

GRADES = {
    "Иванов": [5, 4, 5, 3, 4],
    "Петрова": [5, 5, 5, 4, 5],
    "Сидоров": [3, 3, 4, 2, 3],
    "Козлова": [4, 4, 4, 5, 3],
}


def summary(grades):
    rows = []
    for name in sorted(grades):
        marks = grades[name]
        rows.append((name, statistics.mean(marks), statistics.median(marks), min(marks), max(marks)))
    return rows


def letter(avg):
    if avg >= 4.5:
        return "A"
    if avg >= 3.5:
        return "B"
    if avg >= 2.5:
        return "C"
    return "D"


for name, mean, median, low, high in summary(GRADES):
    print("%-8s mean=%.2f median=%s range=%d..%d grade=%s" % (name, mean, median, low, high, letter(mean)))
all_marks = []
for marks in GRADES.values():
    all_marks.extend(marks)
print("общая средняя: %.3f, stdev: %.3f" % (statistics.mean(all_marks), statistics.stdev(all_marks)))
print("буквы:", string.ascii_uppercase[:4], "цифры:", string.digits)
