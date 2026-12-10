"""gamma → alpha (отложенный импорт внутри функции замыкает цикл alpha → beta → gamma → alpha)."""


def step_gamma(n):
    import alpha

    return alpha.finish(n * 2)
