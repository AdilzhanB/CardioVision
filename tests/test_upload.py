"""Upload acceptance must agree with the browser after the final resize."""
import cv2
import numpy as np
import pytest

pytest.importorskip("fastapi")  # server/requirements.txt
from fastapi import HTTPException
from server.app import decode_photo


def jpeg(w, h):
    return cv2.imencode(".jpg", np.zeros((h, w, 3), np.uint8))[1].tobytes()


@pytest.mark.parametrize("w,h", [(900, 499), (800, 6000), (6000, 998)])
def test_too_small_after_resize(w, h):
    with pytest.raises(HTTPException) as error:
        decode_photo(jpeg(w, h))
    assert error.value.status_code == 422
    assert "500 px" in error.value.detail


@pytest.mark.parametrize("w,h,shape", [(900, 500, (500, 900)), (6000, 1000, (500, 3000)),
                                       (1500, 6000, (3000, 750)), (6000, 999, (500, 3000))])
def test_accepted_sizes(w, h, shape):
    assert decode_photo(jpeg(w, h)).shape[:2] == shape
