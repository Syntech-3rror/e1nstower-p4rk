# 아인스타워 차량 확인

주차된 차의 번호판을 찍거나 번호 전체를 넣어 등록 차량인지 확인하는 폰용 웹앱입니다.

- 이 저장소에는 화면 코드와 글자 인식 파일만 있습니다. 차량번호 명단, 확인 코드, 시트 주소는 없습니다.
- 명단은 비공개 구글 시트에 있고, `sheet-script/Code.gs`가 번호 전체가 일치하는지만 알려 줍니다. 뒤 4자리만 보내면 그 번호로 끝나는 등록 번호를 돌려줍니다. 호수와 메모는 관리자 폰에만 보냅니다.
- 사진은 폰 안에서만 읽고 밖으로 보내지 않습니다.
- 연결된 폰은 방문차량을 24시간 동안 등록할 수 있습니다. 번호와 호수는 비공개 시트에 저장하고, 호수는 관리자 폰에만 보냅니다.
- 카카오톡 챗봇에서도 비밀번호로 확인한 입주민이 방문차량을 등록하고 입주민 차량을 신청할 수 있습니다. 신청한 차는 관리자가 관리자 폰에서 승인해야 명단에 들어갑니다.
- 폰을 연결할 때 사는 호수를 적습니다. 누구 폰인지 알아보는 데만 쓰며 비공개 시트에만 남습니다. 본인이 적는 값이라 신원을 확인해 주지는 않습니다.

## 구성

- `index.html`, `style.css`, `app.js`: 화면과 동작
- `sw.js`, `manifest.webmanifest`, `icons/`: 앱 설치
- `ocr/`: 폰 안 번호판 인식
- `sheet-script/Code.gs`: 구글 시트에 붙이는 조회 프로그램

## 가져다 쓴 것

- PaddleOCR PP-OCRv4 mobile det, korean PP-OCRv5 mobile rec (ONNX 변환본), Apache-2.0: `ocr/LICENSE-paddleocr.txt`
- onnxruntime-web 1.31.1, MIT: `ocr/LICENSE-onnxruntime.txt`
- Do Hyeon 글꼴 (필요한 글자만 추림), SIL OFL 1.1: `fonts/LICENSE-dohyeon.txt`
