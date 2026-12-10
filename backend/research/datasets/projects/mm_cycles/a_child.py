"""Наследник второго уровня: метод базового класса вызывается через self."""

from m_mid import Mid


class Child(Mid):
    def run(self):
        return self.base_method() + self.mid_method()
