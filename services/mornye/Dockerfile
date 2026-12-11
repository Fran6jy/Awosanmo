FROM ghcr.io/mornyeapp/mornye-python@sha256:b158e64b084ce52c4320feaaa1df99c7b898d36488b6dfd1550a58c8177535b5
USER root
COPY services/mornye/enable_queue_controls.py /tmp/enable_queue_controls.py
RUN python /tmp/enable_queue_controls.py && rm /tmp/enable_queue_controls.py
