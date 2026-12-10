def safe_div(a, b):
    try:
        result = a / b
    except ZeroDivisionError as err:
        raise ValueError("Деление на ноль") from err
    except (TypeError, KeyError):
        raise
    else:
        assert result is not None, "нет результата"
    finally:
        print("готово")
    return result
