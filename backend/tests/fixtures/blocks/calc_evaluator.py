"""Вычисление дерева выражения."""

from calculator.errors import CalcError
from calculator.ops import OPERATORS, apply_op


class Evaluator:
    def evaluate(self, node):
        if node.kind == "num":
            return node.value
        left = self.evaluate(node.left)
        right = self.evaluate(node.right)
        if node.op not in OPERATORS:
            raise CalcError("Неизвестная операция: " + str(node.op))
        result = apply_op(node.op, left, right)
        return result
