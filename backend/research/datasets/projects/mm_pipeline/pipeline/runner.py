"""Исполнитель конвейера и сводка."""

import statistics

from pipeline import stages


def run_pipeline(data, steps):
    for step in steps:
        data = step(data)
    return data


def summarize(values):
    if not values:
        return "пусто"
    numbers = stages.to_numbers([str(v) for v in values])
    return "n=" + str(len(numbers)) + " mean=" + str(statistics.mean(numbers))
