# StoryArchive

인물·장소·마지막 확인 위치와 변화 기록을 관리하는 OpenAI 기반 스토리 도감 Chrome 확장 프로그램입니다.

사용자가 선택한 스토리를 분석하여 필요한 정보를 정리하고, 이야기의 흐름에 집중할 수 있도록 돕습니다.

<br>

## 1. 확장 프로그램 다운로드

**[StoryArchive 확장 프로그램 다운로드 (extension.zip)](https://github.com/user-attachments/files/36117094/extension.zip)**

별도의 로컬 서버 실행이나 개인 OpenAI API 키 설정 없이 이용할 수 있습니다.

<br>

## 2. 설치 방법

1. `extension.zip`을 다운로드하고 압축을 해제합니다.
2. Chrome 주소창에 `chrome://extensions`를 입력합니다.
3. 우측 상단의 **개발자 모드**를 활성화합니다.
4. **압축해제된 확장 프로그램 로드**를 클릭하고 `manifest.json`이 있는 `extension` 폴더를 선택합니다.

<br>

## 3. 실행 방법

1. 제타 스토리챗 화면에서 우측의 책 모양 버튼을 클릭하여 도감을 엽니다.
2. **스토리 분석 → 분석 설정**에서 **Render 평가 서버 (기본)**를 선택합니다.
3. 별도로 제출한 **결과물 설명서 2페이지**의 평가용 접근 코드를 입력하고 저장합니다.
4. 분석하고 싶은 가상 스토리의 범위를 복사하여 분석 입력창에 붙여넣습니다(최대 2,000자).
5. OpenAI 데이터 전송에 동의한 뒤 **도감 업데이트**를 클릭합니다.
6. 인물 도감, 장소 도감, 마지막 확인 위치 및 타임라인을 확인합니다.

<br>

## 4. 보조 평가 환경

제타 스토리챗에서 실행하기 어려운 경우, 확장 프로그램 설치 후 아래 페이지에서도 평가할 수 있습니다.

- [Chrome 확장 보조 평가 화면](https://storyarchive.onrender.com/extension-demo)
- [서버 연결 상태 확인](https://storyarchive.onrender.com/healthz)

<br>

## 5. 실행 시 참고 사항

- AI 분석 기능을 이용하려면 평가용 접근 코드를 등록해야 합니다.
- 평가용 접근 코드와 유효기간은 별도로 제출한 결과물 설명서에서 확인해 주세요.
- 분석 설정 창이 열리지 않으면 페이지를 새로고침한 후 다시 실행해 주세요.
- 분석 실패 시 서버 상태를 확인한 후 다시 시도해 주세요.
- 오류가 지속되면 rlaehdcks1010@gmail.com으로 문의해 주세요.

<br>

프로젝트의 상세 내용과 개발 과정은 별도로 제출한 결과물 설명서에 정리되어 있습니다.

<br>

## 6. 시연 영상

> 썸네일을 클릭하면 유튜브 시연 영상으로 이동합니다.

<a href="https://youtu.be/Bpi0QF9sDJQ">
  <img src="https://img.youtube.com/vi/Bpi0QF9sDJQ/maxresdefault.jpg"
       alt="StoryArchive 기능 시연"
       width="400">
</a>
