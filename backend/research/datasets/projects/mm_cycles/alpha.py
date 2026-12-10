"""alpha → beta (на уровне модуля)."""

import beta


def start(n):
    return beta.step(n)


def finish(n):
    return "готово:" + str(n)
